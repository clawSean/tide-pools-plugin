import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeStores, discover, probe } from '../adapters/native-profiles.mjs';
import { probeProfile, parseGrok, parseClaude } from '../adapters/profile-usage.mjs';
import { buildProviderMap, mergeFallback } from '../adapters/index.mjs';
import { normalizeProviders } from '../adapters/openclaw-status.mjs';
import { formatUsageReport } from '../usage-core.mjs';

const cred = (provider, extra = {}) => ({ provider, type: 'oauth', access: 'SECRET_ACCESS', expires: Date.now() + 60000, ...extra });
const profile = c => ({ profileId: `${c.provider}:test`, credential: c, agents: ['test'], instanceId: 'unique-instance' });
const scope = (agent, profiles) => ({ agent, store: { profiles } });

test('SDK discovery reads only configured absolute agent directories, without mutations/prompts', async () => {
  const calls = [];
  const sdk = { loadAuthProfileStoreForRuntimeAsync: async (dir, options) => {
    calls.push({ dir, options }); return { profiles: { 'openai:a': cred('openai') } };
  } };
  const result = await discover({ sdk, agents: [{ id: 'one', agentDir: '/test/one' }] });
  assert.equal(result.profiles.length, 1);
  assert.deepEqual(calls, [{ dir: '/test/one', options: { readOnly: true, allowKeychainPrompt: false } }]);
});

test('SDK partial failures remain visible, and secret exception text is suppressed', async () => {
  const result = await discover({ sdk: { loadAuthProfileStoreForRuntimeAsync: async dir => {
    if (dir === '/bad') throw new Error('SECRET_ACCESS'); return { profiles: {} };
  } }, agents: [{ id: 'good', agentDir: '/good' }, { id: 'bad', agentDir: '/bad' }] });
  assert.equal(result.warnings.length, 1);
  assert.ok(!JSON.stringify(result).includes('SECRET_ACCESS'));
});

test('inherited copies merge, freshest OAuth token wins, same-account profile names survive', () => {
  const a = cred('openai', { accountId: 'account-a', expires: 10 });
  const b = { ...a, access: 'NEW', expires: 20 };
  const rows = mergeStores([scope('one', { a, alias: a }), scope('two', { a: b })]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].credential.access, 'NEW');
  assert.deepEqual(rows[0].agents, ['one', 'two']);
});

test('same name with distinct account IDs or static keys never collapses', () => {
  const rows = mergeStores([
    scope('one', { same: cred('openai', { accountId: 'a' }), key: cred('openrouter', { type: 'api_key', key: 'one' }) }),
    scope('two', { same: cred('openai', { accountId: 'b' }), key: cred('openrouter', { type: 'api_key', key: 'two' }) }),
  ]);
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map(r => r.instanceId)).size, 4);
});

test('expired OAuth stays visible and performs no request', async () => {
  const row = await probeProfile(profile(cred('openai', { expires: 1 })), { openaiProbe: () => assert.fail('network') });
  assert.match(row.error, /expired/);
  assert.equal(row.instanceId, 'unique-instance');
  assert.ok(!JSON.stringify(row).includes('SECRET_ACCESS'));
});

test('Claude setup tokens use the explicitly selected CLI token, never ambient OAuth', async () => {
  const row = await probeProfile(profile(cred('anthropic', { type: 'token', token: 'SECRET_TOKEN' })), { fetchFn: () => assert.fail('OAuth network'), claudeProbe: async token => {
    assert.equal(token, 'SECRET_TOKEN'); return { windows: [{ label: '5h', leftPercent: 90 }] };
  } });
  assert.equal(row.windows[0].leftPercent, 90);
  assert.ok(!JSON.stringify(row).includes('SECRET_TOKEN'));
});

test('unsupported and missing credential rows remain explicit', async () => {
  const local = await probeProfile(profile(cred('local-test', { type: 'api_key', key: 'local' })));
  assert.match(local.summary, /No account-scoped/);
  const missing = await probeProfile(profile(cred('xai', { access: null })));
  assert.match(missing.error, /Credential unavailable/);
});

test('OpenAI sends the selected account and projects no credential metadata', async () => {
  const row = await probeProfile(profile(cred('openai', { accountId: 'workspace-b' })), {
    openaiProbe: async (url, request) => {
      assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage');
      assert.equal(request.accountId, 'workspace-b');
      assert.equal(request.token, 'SECRET_ACCESS');
      return { windows: [{ label: 'week', leftPercent: 42 }], meta: { token: request.token }, billing: [{ amount: 5, unit: 'credits', type: 'balance' }] };
    },
  });
  assert.equal(row.windows[0].leftPercent, 42);
  assert.equal(row.billing[0].unit, 'credits');
  assert.ok(!JSON.stringify(row).includes('SECRET_ACCESS'));
});

test('Grok probes the subscription endpoint, not the API key billing endpoint', async () => {
  const row = await probeProfile(profile(cred('xai')), { fetchFn: async (url, options) => {
    assert.equal(url, 'https://cli-chat-proxy.grok.com/v1/billing?format=credits');
    assert.equal(options.headers.Authorization, 'Bearer SECRET_ACCESS');
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ config: { creditUsagePercent: 20, currentPeriod: { type: 'WEEKLY' } } }));
  } });
  assert.equal(row.windows[0].leftPercent, 80);
  assert.equal(row.windows[0].label, 'week');
});

test('one failing profile does not hide successful siblings', async () => {
  const sdk = { loadAuthProfileStoreForRuntimeAsync: async () => ({ profiles: {
    a: cred('xai', { access: 'bad' }), b: cred('xai', { access: 'good' }),
  } }) };
  const result = await probe({ sdk, agents: [{ id: 'test', agentDir: '/test' }], fetchFn: async (_, options) => {
    if (options.headers.Authorization.endsWith('bad')) return new Response('SECRET_ACCESS', { status: 401 });
    return new Response(JSON.stringify({ config: { creditUsagePercent: 30 } }));
  } });
  assert.equal(result.providers.length, 2);
  assert.equal(result.providers[0].error, 'HTTP 401');
  assert.equal(result.providers[1].windows[0].leftPercent, 70);
  assert.ok(!JSON.stringify(result).includes('SECRET_ACCESS'));
});

test('Grok missing quota is unknown, not zero used; prepaid balance preserved', () => {
  const result = parseGrok({ config: { prepaidBalance: { val: '1234' } } });
  assert.deepEqual(result.windows, []);
  assert.equal(result.billing[0].amount, 12.34);
  assert.match(result.summary, /not reported/);
});

test('Grok numeric-string percentages and raw-count fallback work', () => {
  assert.equal(parseGrok({ config: { credit_usage_percent: '7.5' } }).windows[0].leftPercent, 92.5);
  assert.equal(parseGrok({ config: { used: { val: '20' }, monthly_limit: { val: '40' } } }).windows[0].leftPercent, 50);
  assert.deepEqual(parseGrok({ config: { creditUsagePercent: 'invalid' } }).windows, []);
});

test('Claude OAuth preserves model-specific windows and extra usage', async () => {
  const data = { five_hour: { utilization: '10' }, seven_day_sonnet: { utilization: 25 }, extra_usage: { is_enabled: true, used_credits: 123, monthly_limit: 500 } };
  const parsed = parseClaude(data);
  assert.equal(parsed.windows.length, 2);
  assert.equal(parsed.billing[0].used, 1.23);
  const row = await probeProfile(profile(cred('anthropic')), { fetchFn: async () => new Response(JSON.stringify(data)) });
  const text = await formatUsageReport({ providers: [row] }, { includeEnrichment: false });
  assert.match(text, /Sonnet week/);
  assert.match(text, /1.23 \/ 5 USD/);
});

test('OpenRouter partial billing warning and key label cannot leak secrets', async () => {
  const row = await probeProfile(profile(cred('openrouter', { type: 'api_key', key: 'SECRET_KEY' })), { openrouterProbe: async () => ({
    provider: 'openrouter', windows: [], openrouter: { credits: null, key: { label: 'SECRET_KEY', limit: 5 }, warnings: ['SECRET_KEY'] },
  }) });
  assert.ok(!JSON.stringify(row).includes('SECRET_KEY'));
});

test('failed request errors contain status only, never remote bodies', async () => {
  const row = await probeProfile(profile(cred('openai')), { openaiProbe: async () => { throw new Error('HTTP 403: SECRET_ACCESS'); } });
  assert.equal(row.error, 'HTTP 403');
});

test('legacy fallback retains unmatched providers and same-provider account rows', () => {
  const { providerMap, directProviders } = buildProviderMap([{ id: 'direct', result: { available: true, providers: [{ provider: 'openai', instanceId: 'a' }] } }]);
  mergeFallback({ id: 'fallback', result: { available: true, providers: [
    { provider: 'xai' }, { provider: 'openai', instanceId: 'b' }, { provider: 'openai', instanceId: 'a', error: 'must not replace' },
  ] } }, providerMap, directProviders, true);
  assert.equal(providerMap.size, 3);
  assert.equal(providerMap.get('a').error, undefined);
});

test('legacy normalization preserves profile identity, summaries and billing', () => {
  const [row] = normalizeProviders([{ provider: 'openai', authProfileId: 'b', windows: [], summary: 'Credits', billing: [{ amount: 5 }] }]);
  assert.equal(row.instanceId, 'openai:b');
  assert.equal(row.summary, 'Credits');
  assert.equal(row.billing[0].amount, 5);
});

test('native no-venice option omits only Venice and still reports unsupported profiles', async () => {
  const result = await probe({ includeVenice: false, sdk: { loadAuthProfileStoreForRuntimeAsync: async () => ({ profiles: {
    v: cred('venice', { type: 'api_key' }), l: cred('local', { type: 'api_key' }),
  } }) }, agents: [{ id: 'test', agentDir: '/test' }] });
  assert.equal(result.providers.length, 1);
  assert.equal(result.providers[0].provider, 'local');
});

test('partial discovery warning is visible in the text report', async () => {
  const text = await formatUsageReport({ providers: [], adapterResults: [{ warnings: ['One store unavailable'] }] }, { includeEnrichment: false });
  assert.match(text, /Partial coverage/);
});
