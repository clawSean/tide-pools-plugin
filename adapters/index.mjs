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

import * as meteredServices from "./service-usage.mjs";
import * as nativeProfiles from "./native-profiles.mjs";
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
  const [native, services] = await Promise.all([nativeProfiles.probe(opts), meteredServices.probe(opts)]);
  // Do not fall back to obsolete credential files or hide SDK discovery failure.
  return {
    providers: [...native.providers, ...services.providers],
    selection: native.selection || null,
    adapterResults: [
      { id: nativeProfiles.id, available: native.available, providerCount: native.providers.length,
        warnings: [...(native.warnings || []), ...(native.error ? [native.error] : []),
          ...(native.available && !native.providers.length ? ['No configured auth profiles discovered'] : [])] },
      { id: meteredServices.id, available: services.available, providerCount: services.providers.length, warnings: services.warnings },
    ],
  };
}
