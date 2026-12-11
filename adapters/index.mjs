/**
 * Adapter Registry
 *
 * Manages all source adapters and resolves the best data per provider.
 * Rules:
 *  - Direct provider adapters (e.g. openai-codex-oauth, anthropic-cli-usage) beat generic ones (openclaw-status)
 *  - If a direct adapter fails, fall back to openclaw-status data for that provider
 *  - Every adapter runs with its own timeout + try/catch — one failure never blocks others
 *  - Venice is special (uses Diem, not standard windows) — handled in formatting
 *  - Multiple auth profiles of the same provider kind each get their own row (keyed by instanceId)
 */

import * as nativeProfiles from "./native-profiles.mjs";
import * as openclawStatus from "./openclaw-status.mjs";
import * as openaiCodexOauth from "./openai-codex-oauth.mjs";
import * as anthropicCliUsage from "./anthropic-cli-usage.mjs";
import * as openrouterApi from "./openrouter-api.mjs";
import * as veniceDiem from "./venice-diem.mjs";

/** All registered adapters, ordered by priority (direct > generic) */
const ADAPTERS = [
  { module: openaiCodexOauth, priority: 10, direct: true },
  { module: anthropicCliUsage, priority: 10, direct: true, timeoutMs: 70_000 },
  { module: openrouterApi, priority: 10, direct: true },
  { module: veniceDiem, priority: 10, direct: true },
  { module: openclawStatus, priority: 0, direct: false },
];

/**
 * Run a single adapter with timeout protection.
 */
async function runAdapter(adapter, timeoutMs = 35_000, context = {}) {
  let timer;
  try {
    if (!adapter.module.isAvailable()) {
      return {
        id: adapter.module.id,
        skipped: true,
        reason: "not available",
        result: null,
      };
    }

    const result = await Promise.race([
      adapter.module.probe(context),
      new Promise((_, reject) =>
        timer = setTimeout(() => reject(new Error("Adapter timed out")), timeoutMs)
      ),
    ]);

    return {
      id: adapter.module.id,
      skipped: false,
      reason: null,
      result,
    };
  } catch (err) {
    return {
      id: adapter.module.id,
      skipped: false,
      reason: `error: ${err?.message || String(err)}`,
      result: {
        available: false,
        providers: [],
        error: err?.message || String(err),
        source: adapter.module.id,
      },
    };
  } finally { clearTimeout(timer); }
}

/**
 * Build provider map and direct-provider-kind set from a list of adapter results.
 * Each provider is keyed by p.instanceId (falling back to p.provider) so that
 * multiple auth profiles of the same provider kind each get their own row.
 *
 * Exported for testing.
 *
 * @param {object[]} directResults - array of runAdapter return values
 * @returns {{ providerMap: Map, directProviders: Set }}
 */
export function buildProviderMap(directResults) {
  const providerMap = new Map();
  const directProviders = new Set();

  for (const ar of directResults) {
    if (ar.skipped || !ar.result?.available) continue;
    for (const p of ar.result.providers || []) {
      directProviders.add(p.provider);
      const instKey = p.instanceId || p.provider;
      providerMap.set(instKey, { ...p, instanceId: instKey, source: ar.id, sourceType: "direct" });
    }
  }

  return { providerMap, directProviders };
}

/**
 * Preserve distinct account-scoped fallback rows. Unscoped provider totals
 * cannot replace or be assigned to an account-scoped direct measurement.
 */
export function mergeFallback(fallbackResult, providerMap, directProviders, includeVenice) {
  if (!fallbackResult || fallbackResult.skipped || !fallbackResult.result?.available) return;

  for (const p of fallbackResult.result.providers || []) {
    const kind = p.provider;
    if (p.instanceId ? providerMap.has(p.instanceId) : directProviders.has(kind)) continue;
    if (kind.includes("venice") && !includeVenice) continue;

    const instKey = p.instanceId || kind;
    providerMap.set(instKey, {
      ...p,
      instanceId: instKey,
      source: fallbackResult.id,
      sourceType: "fallback",
    });
  }
}

/**
 * Resolve the best provider data by running all adapters and merging results.
 *
 * Direct adapters run first (truly in parallel). The openclaw-status fallback
 * always contributes providers not covered directly. Modern SDK inventory
 * replaces the legacy path when available.
 *
 * @param {object} opts
 * @param {boolean} opts.includeVenice - include Venice adapter (default: true)
 * @param {number}  opts.adapterTimeoutMs - per-adapter timeout (default: 15000)
 * @returns {{ providers: object[], adapterResults: object[] }}
 */
export async function resolveAll(opts = {}) {
  const native = await nativeProfiles.probe(opts);
  if (native.available) return {
    providers: native.providers,
    adapterResults: [{ id: nativeProfiles.id, available: true, providerCount: native.providers.length, warnings: native.warnings }],
  };
  const includeVenice = opts.includeVenice !== false;
  const timeoutMs = opts.adapterTimeoutMs || Number(process.env.TIDE_POOLS_ADAPTER_TIMEOUT_MS || 0) || 25_000;
  const anthropicSource = String(opts.anthropicSource || "auto").toLowerCase();

  const directAdapters = ADAPTERS.filter((a) => {
    if (!a.direct) return false;
    if (!includeVenice && a.module.id === "venice-diem") return false;
    if (anthropicSource === "api" && a.module.id === "anthropic-cli-usage") return false;
    return true;
  });

  const fallbackAdapter = ADAPTERS.find((a) => !a.direct);

  // Fire the fallback concurrently with an AbortController so we can
  // kill the child process if direct adapters cover everything.
  const fallbackAc = new AbortController();
  const fallbackPromise = fallbackAdapter
    ? runAdapter(fallbackAdapter, timeoutMs, { anthropicSource, signal: fallbackAc.signal }).catch(() => null)
    : null;

  // Run all direct adapters in parallel and wait for them
  const directResults = await Promise.all(
    directAdapters.map((a) => runAdapter(a, a.timeoutMs || timeoutMs, { anthropicSource }))
  );

  // Collect direct provider data, keyed by instanceId to preserve same-kind profiles
  const { providerMap, directProviders } = buildProviderMap(directResults);

  // A direct success says nothing about other configured provider kinds.
  const fallbackResult = fallbackPromise ? await fallbackPromise : null;
  mergeFallback(fallbackResult, providerMap, directProviders, includeVenice);

  const providers = [...providerMap.values()].sort((a, b) => {
    if (a.sourceType === "direct" && b.sourceType !== "direct") return -1;
    if (a.sourceType !== "direct" && b.sourceType === "direct") return 1;
    return (a.displayName || "").localeCompare(b.displayName || "");
  });

  const allResults = [{ id: nativeProfiles.id, result: native }, ...directResults, ...(fallbackResult ? [fallbackResult] : [])];
  return {
    providers,
    adapterResults: allResults.map((ar) => ({
      id: ar.id,
      skipped: ar.skipped,
      reason: ar.reason,
      available: ar.result?.available ?? false,
      providerCount: ar.result?.providers?.length ?? 0,
      error: ar.result?.error || null,
    })),
  };
}
