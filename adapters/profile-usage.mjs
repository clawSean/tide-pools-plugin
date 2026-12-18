/** Account-bound usage probes. Credentials never enter returned snapshots. */
import { probeOneToken } from './openai-codex-oauth.mjs';
import { probeClaudeToken } from './claude-rate-limits.mjs';
import { probeOneKey } from './openrouter-api.mjs';

const names = { openai: 'OpenAI', 'openai-codex': 'OpenAI', anthropic: 'Claude', claude: 'Claude', xai: 'Grok', 'x-ai': 'Grok', openrouter: 'OpenRouter', venice: 'Venice' };
const canonical = p => ({ 'openai-codex': 'openai', 'x-ai': 'xai', claude: 'anthropic' }[p] || p);
const number = n => (typeof n === 'number' || typeof n === 'string' && n.trim()) && Number.isFinite(Number(n)) ? Number(n) : null;
const window = (label, pct, resetAt) => ({ label, usedPercent: pct, leftPercent: Math.max(0, 100 - pct), resetAt });

export function parseGrok(data) {
  const c = data?.config;
  if (!c || typeof c !== 'object') throw new Error('Malformed billing response');
  let pct = number(c.creditUsagePercent ?? c.credit_usage_percent);
  const used = number(c.used?.val), limit = number((c.monthlyLimit ?? c.monthly_limit)?.val);
  if (pct == null && used != null && used >= 0 && limit > 0) pct = used / limit * 100;
  const period = c.currentPeriod ?? c.current_period;
  const label = String(period?.type || '').endsWith('WEEKLY') ? 'week' : 'month';
  const resetAt = period?.end ?? c.billingPeriodEnd ?? c.billing_period_end ?? null;
  const balance = number((c.prepaidBalance ?? c.prepaid_balance)?.val);
  const windows = pct != null && pct >= 0 ? [window(label, pct, resetAt)] : [];
  // A CLI OAuth billing response proves subscription context only. The tier is
  // reported solely when the response contains one; never assume a paid tier.
  const rawTier = data.subscription_tier ?? data.subscriptionTier;
  const tier = typeof rawTier === 'string' && rawTier.trim() ? rawTier.trim().slice(0, 40) : null;
  return {
    windows, plan: tier,
    subscription: { context: 'grok-cli-oauth', tier, tierVerified: !!tier },
    quota: { reported: windows.length > 0, period: period?.type ? label : null,
      resetAt: typeof resetAt === 'string' || typeof resetAt === 'number' ? resetAt : null },
    billing: balance != null && balance >= 0 ? [{ type: 'balance', amount: balance / 100, unit: 'USD' }] : [],
    summary: windows.length ? null : 'Included usage not reported',
  };
}

export function parseClaude(data) {
  const windows = [];
  for (const [key, label] of [['five_hour', '5h'], ['seven_day', 'week'], ['seven_day_sonnet', 'Sonnet week'], ['seven_day_opus', 'Opus week']]) {
    const w = data?.[key], pct = number(w?.utilization);
    if (pct != null && pct >= 0) windows.push(window(label, pct, w.resets_at ?? null));
  }
  const extra = data?.extra_usage;
  const used = number(extra?.used_credits), limit = number(extra?.monthly_limit);
  const billing = extra?.is_enabled && used != null && limit != null
    ? [{ type: 'budget', used: used / 100, limit: limit / 100, unit: extra.currency || 'USD' }] : [];
  return { windows, billing, error: windows.length || billing.length ? null : 'Usage response contained no quota data' };
}

async function getJson(url, token, headers, fetchFn) {
  const response = await fetchFn(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12000), redirect: 'error',
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`HTTP ${response.status}`); }
  return response.json();
}

export async function probeProfile(profile, { fetchFn = fetch, openaiProbe = probeOneToken, openrouterProbe = probeOneKey, claudeProbe = probeClaudeToken, claudeRequests = new Map(), bypassCache = false } = {}) {
  const c = profile.credential, provider = canonical(c.provider);
  const label = c.label || c.name || profile.profileId;
  const row = {
    provider, instanceId: profile.instanceId, profileId: profile.profileId,
    displayName: `${names[c.provider] || c.provider} [${label}]`,
    agents: profile.agents, authType: c.type, windows: [],
    source: 'native-profiles', sourceType: 'direct', profileScoped: true,
  };
  if (c.type === 'oauth' && c.expires > 0 && c.expires <= Date.now()) {
    return { ...row, error: 'Saved access token expired; reauthenticate/refresh through OpenClaw' };
  }
  if (provider === 'anthropic' && c.type === 'token') {
    const token = c.token;
    if (typeof token !== 'string' || !token) return { ...row, error: 'Setup token unavailable' };
    try {
      if (!claudeRequests.has(token)) claudeRequests.set(token, Promise.resolve().then(() => claudeProbe(token, { bypassCache })));
      return { ...row, ...await claudeRequests.get(token) };
    } catch { return { ...row, error: 'Claude quota probe failed' }; }
  }
  const token = c.type === 'oauth' ? c.access : c.type === 'api_key' ? c.key : c.token;
  const supported = c.type === 'oauth' && ['openai', 'xai', 'anthropic'].includes(provider)
    || c.type === 'api_key' && ['openrouter','venice'].includes(provider);
  if (!supported) return { ...row, summary: 'No account-scoped quota probe for this provider/auth type' };
  if (typeof token !== 'string' || !token.trim()) return { ...row, error: 'Credential unavailable (secret reference or missing value)' };
  try {
    let result;
    if (provider === 'openai') {
      result = await openaiProbe('https://chatgpt.com/backend-api/wham/usage', {
        token, instanceId: row.instanceId, source: 'profile', profileKey: profile.profileId,
        accountId: c.accountId || null, accountPlan: c.chatgptPlanType || null,
      });
    } else if (provider === 'openrouter') {
      result = await openrouterProbe('https://openrouter.ai/api/v1', {
        key: token, instanceId: row.instanceId, source: 'profile', profileKey: profile.profileId,
      });
      if (!result.provider) throw new Error('Provider usage request failed');
    } else if (provider === 'venice') {
      const data = await getJson('https://api.venice.ai/api/v1/api_keys/rate_limits', token, {}, fetchFn);
      const balances = data.data?.balances;
      const billing = [];
      for (const unit of ['USD','DIEM','BUNDLED_CREDITS']) {
        const amount = number(balances?.[unit]);
        if (amount != null) billing.push({ type: 'balance', amount, unit });
      }
      result = { billing, error: billing.length ? null : 'Balance response contained no balances' };
    } else if (provider === 'xai') {
      result = parseGrok(await getJson('https://cli-chat-proxy.grok.com/v1/billing?format=credits', token, {
        'x-grok-client-mode': 'cli', 'x-grok-client-version': '1.0.13',
      }, fetchFn));
    } else {
      result = parseClaude(await getJson('https://api.anthropic.com/api/oauth/usage', token, {
        'anthropic-version': '2023-06-01', 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'tide-pools',
      }, fetchFn));
    }
    // Explicit projection: no raw payloads, emails, key previews or auth fields.
    return { ...row, windows: result.windows || [], plan: result.plan || null,
      billing: result.billing || [], summary: result.summary || null,
      error: result.error || null,
      ...(result.subscription ? { subscription: result.subscription, quota: result.quota } : {}),
      ...(result.openrouter ? { openrouter: {
        credits: result.openrouter.credits,
        key: result.openrouter.key ? { ...result.openrouter.key, label: null } : null,
        warnings: result.openrouter.warnings?.length ? ['Some account billing data unavailable'] : [],
      } } : {}) };
  } catch (error) {
    const status = String(error?.message).match(/^HTTP (\d{3})(?::|$)/)?.[1];
    return { ...row, error: status ? `HTTP ${status}` : 'Provider usage request failed or timed out' };
  }
}
