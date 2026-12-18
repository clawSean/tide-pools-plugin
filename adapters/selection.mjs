/** Non-secret selection metadata for deterministic, agent-scoped display order.
 *
 * Copies only: agent ids, model refs (primary/fallbacks), model alias names,
 * auth.order profile-id lists, per-agent stored order and lastGood profile ids.
 * Never credentials, usage stats, cooldowns or any telemetry. Nothing here labels
 * a profile or provider as "current": it only ranks rows for display.
 */
const ALIASES = { 'openai-codex': 'openai', 'x-ai': 'xai', claude: 'anthropic' };
const clean = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const canonicalProvider = value => {
  const p = clean(value, 64).toLowerCase();
  return ALIASES[p] || p;
};
/** "openai-codex:work" -> "openai:work" so legacy order entries still match. */
export const canonicalProfileId = value => {
  const id = clean(value);
  const i = id.indexOf(':');
  return i > 0 ? `${canonicalProvider(id.slice(0, i))}${id.slice(i)}` : id;
};
const idList = list => Array.isArray(list) ? [...new Set(list.map(canonicalProfileId).filter(Boolean))].slice(0, 64) : [];
function orderMap(order) {
  const out = {};
  if (!order || typeof order !== 'object') return out;
  for (const key of Object.keys(order).sort()) {
    const provider = canonicalProvider(key);
    if (!provider) continue;
    // Merge alias keys (openai-codex + openai) preserving first-seen order.
    out[provider] = [...new Set([...(out[provider] || []), ...idList(order[key])])];
  }
  return out;
}
function lastGoodMap(lastGood) {
  const out = {};
  if (!lastGood || typeof lastGood !== 'object') return out;
  for (const key of Object.keys(lastGood).sort()) {
    const provider = canonicalProvider(key), id = canonicalProfileId(lastGood[key]);
    if (provider && id && !out[provider]) out[provider] = id;
  }
  return out;
}
function modelSpec(model) {
  if (typeof model === 'string') return { primary: clean(model) || null };
  if (!model || typeof model !== 'object') return {};
  const spec = {};
  if (clean(model.primary)) spec.primary = clean(model.primary);
  if (Array.isArray(model.fallbacks)) spec.fallbacks = model.fallbacks.map(x => clean(x)).filter(Boolean).slice(0, 32);
  return spec;
}
function aliasMap(...maps) {
  const out = {};
  for (const map of maps) {
    if (!map || typeof map !== 'object') continue;
    for (const ref of Object.keys(map).sort()) {
      const alias = clean(map[ref]?.alias, 64).toLowerCase();
      if (alias && ref.includes('/') && !out[alias]) out[alias] = clean(ref);
    }
  }
  return out;
}
/** Provider of a model ref; bare aliases resolve through configured alias names. */
export function refProvider(ref, aliases = {}) {
  const r = clean(ref);
  if (!r) return null;
  const resolved = r.includes('/') ? r : aliases[r.toLowerCase()];
  if (!resolved || !resolved.includes('/')) return null;
  return canonicalProvider(resolved.slice(0, resolved.indexOf('/'))) || null;
}

/**
 * @param {{config?: object, scopes?: {agent: string, store: object}[], defaultAgent?: string}} input
 */
export function extractSelection({ config, scopes = [], defaultAgent } = {}) {
  const defaults = config?.agents?.defaults || {};
  const listed = Array.isArray(config?.agents?.list) ? config.agents.list : [];
  const ids = new Set(scopes.map(s => clean(s.agent, 64)).filter(Boolean));
  for (const a of listed) if (clean(a?.id, 64)) ids.add(clean(a.id, 64));
  const agentIds = [...ids].sort();
  const agents = {};
  for (const id of agentIds) {
    const entry = listed.find(a => clean(a?.id, 64) === id) || {};
    // Agent model overrides defaults field by field; a string model replaces only primary.
    const model = { ...modelSpec(defaults.model), ...modelSpec(entry.model) };
    const aliases = aliasMap(entry.models, defaults.models);
    const providerOrder = [...new Set([model.primary, ...(model.fallbacks || [])].map(r => refProvider(r, aliases)).filter(Boolean))];
    const store = scopes.find(s => s.agent === id)?.store || {};
    agents[id] = {
      primary: model.primary || null, fallbacks: model.fallbacks || [], providerOrder,
      order: orderMap(store.order), lastGood: lastGoodMap(store.lastGood),
    };
  }
  const fallbackDefault = agentIds.includes('main') ? 'main' : agentIds[0] || null;
  return {
    defaultAgent: agentIds.includes(clean(defaultAgent, 64)) ? clean(defaultAgent, 64) : fallbackDefault,
    agentIds, authOrder: orderMap(config?.auth?.order), agents,
  };
}

const resolveAgent = (selection, agentId) =>
  selection?.agents?.[agentId] ? agentId : selection?.defaultAgent && selection.agents?.[selection.defaultAgent] ? selection.defaultAgent : null;

/** Provider rank: selected agent primary, then fallbacks, then (caller) alphabetic. */
export function providerRank(selection, agentId) {
  const id = resolveAgent(selection, agentId);
  const order = id ? selection.agents[id].providerOrder || [] : [];
  return provider => { const i = order.indexOf(canonicalProvider(provider)); return i < 0 ? Infinity : i; };
}

/**
 * Profile comparator within one provider:
 * per-agent stored order, then global auth.order, then lastGood only when
 * neither explicit order exists, then display name, then stable instance id.
 */
export function profileComparator(selection, agentId, nameOf) {
  const id = resolveAgent(selection, agentId);
  const agent = id ? selection.agents[id] : {};
  const rank = p => {
    const provider = canonicalProvider(p.provider), pid = canonicalProfileId(p.profileId);
    const stored = agent.order?.[provider] || [], global = selection?.authOrder?.[provider] || [];
    const explicit = [...stored, ...global.filter(x => !stored.includes(x))];
    if (explicit.length) { const i = explicit.indexOf(pid); return i < 0 ? explicit.length : i; }
    return agent.lastGood?.[provider] && agent.lastGood[provider] === pid ? 0 : 1;
  };
  return (a, b) => rank(a) - rank(b)
    || String(nameOf(a)).localeCompare(String(nameOf(b)))
    || String(a.instanceId || a.profileId || '').localeCompare(String(b.instanceId || b.profileId || ''));
}
