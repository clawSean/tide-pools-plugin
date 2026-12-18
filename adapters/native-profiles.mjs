/** Current OpenClaw credential storage, through the public read-only SDK.
 * No SQLite queries, token refresh, login changes, or retired-agent scanning.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { probeProfile } from './profile-usage.mjs';
import { loadSdk, configuredAgents, loadRuntimeConfig, defaultAgentId } from './sdk.mjs';
import { extractSelection } from './selection.mjs';
export const id = 'native-profiles';
export const provider = '*';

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

export async function discover({ sdk, agents, config } = {}) {
  sdk ||= await loadSdk('provider-auth');
  // Injected agents (tests) carry no config unless one is supplied explicitly.
  if (!agents) { config ||= await loadRuntimeConfig(); agents = await configuredAgents(config); }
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
  let selection = null;
  try {
    let def = null;
    if (config) { try { def = await defaultAgentId(config); } catch { warnings.push('Default agent unresolved; using deterministic fallback'); } }
    selection = extractSelection({ config, scopes, defaultAgent: def });
  } catch { warnings.push('Profile ordering metadata unavailable; using name order'); }
  return { profiles: mergeStores(scopes), warnings, selection };
}

export async function probe(opts = {}) {
  try {
    const { profiles, warnings, selection } = await discover(opts);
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
    return { available: true, providers, warnings, selection, source: id };
  } catch {
    // Never stringify SDK exceptions: they may contain credential material.
    return { available: false, providers: [], error: 'Native profile discovery unavailable', source: id };
  }
}
