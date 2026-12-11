/** Current OpenClaw credential storage, through the public read-only SDK.
 * No SQLite queries, token refresh, login changes, or retired-agent scanning.
 */
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { probeProfile } from './profile-usage.mjs';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
export const id = 'native-profiles';
export const provider = '*';

async function loadSdk() {
  try { return await import('openclaw/plugin-sdk/provider-auth'); } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  // Globally installed CLIs are not necessarily on Node's module search path.
  const { stdout } = await exec('npm', ['root', '-g'], { timeout: 5000 });
  const filename = require.resolve('openclaw/plugin-sdk/provider-auth', { paths: [stdout.trim()] });
  return import(pathToFileURL(filename).href);
}

export function mergeStores(scopes) {
  const rows = new Map();
  for (const { agent, store } of scopes) {
    for (const [profileId, credential] of Object.entries(store.profiles || {})) {
      if (!credential?.provider) continue;
      // Account IDs distinguish workspaces sharing a login. Static credentials
      // with the same profile name but different secrets remain distinct.
      const identity = credential.type === 'oauth'
        ? credential.accountId || credential.email || credential.access || ''
        : credential.key || credential.token || JSON.stringify(credential.keyRef || credential.tokenRef || '');
      const digest = createHash('sha256').update(String(identity)).digest('hex').slice(0, 16);
      const key = `${credential.provider}:${profileId}:${digest}`;
      const old = rows.get(key);
      if (old) {
        old.agents.push(agent);
        if ((credential.expires || 0) > (old.credential.expires || 0)) old.credential = credential;
      } else rows.set(key, {
        profileId, credential, agents: [agent],
        instanceId: `profile:${profileId}:${digest}`,
      });
    }
  }
  return [...rows.values()];
}

export async function discover({ sdk, agents } = {}) {
  sdk ||= await loadSdk();
  if (!agents) {
    const { stdout } = await exec('openclaw', ['agents', 'list', '--json'], {
      timeout: 15000, maxBuffer: 2 * 1024 * 1024,
    });
    agents = JSON.parse(stdout);
  }
  if (!Array.isArray(agents) || !agents.length) throw new Error('No configured agents found');
  const scopes = [];
  const warnings = [];
  for (const agent of agents) {
    if (!agent.agentDir || !path.isAbsolute(agent.agentDir)) {
      warnings.push(`Agent ${agent.id}: no absolute auth directory`); continue;
    }
    try {
      const store = await sdk.loadAuthProfileStoreForRuntimeAsync(agent.agentDir, {
        readOnly: true, allowKeychainPrompt: false,
      });
      scopes.push({ agent: agent.id, store });
    } catch { warnings.push(`Agent ${agent.id}: credential store unavailable`); }
  }
  if (!scopes.length) throw new Error('Configured credential stores unavailable');
  return { profiles: mergeStores(scopes), warnings };
}

export async function probe(opts = {}) {
  try {
    const { profiles, warnings } = await discover(opts);
    const selected = profiles.filter(p => opts.includeVenice !== false || p.credential.provider !== 'venice');
    // Limit concurrent provider traffic; every profile keeps its own failure row.
    const providers = new Array(selected.length);
    const probeOptions = { ...opts, claudeRequests: new Map() };
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(6, selected.length) }, async () => {
      while (cursor < selected.length) {
        const i = cursor++;
        providers[i] = await probeProfile(selected[i], probeOptions);
      }
    }));
    return { available: true, providers, warnings, source: id };
  } catch {
    // Never stringify SDK exceptions: they may contain credential material.
    return { available: false, providers: [], error: 'Native profile discovery unavailable', source: id };
  }
}
