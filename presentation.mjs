// Shared, dependency-free presentation helpers (navigation, dashboard, full report).
const finite = value => value != null && value !== '' && Number.isFinite(Number(value));
export const usd = value => Number(value) === 0 ? '$0' : `$${Number(value).toFixed(2)}`;

/**
 * Grok CLI OAuth billing proves subscription context, not a tier or remaining quota.
 * Older cached rows lack `subscription`; only a successful xAI OAuth probe yields
 * windows/billing for xAI, so those rows are treated as subscription context too.
 * Tier is only ever shown when the provider response reported it.
 */
export function subscriptionOf(p) {
  if (p?.subscription) return p.subscription;
  if (['xai', 'x-ai'].includes(p?.provider) && !p.error && !p.serviceScoped && (p.windows?.length || p.billing?.length))
    return { context: 'grok-cli-oauth', tier: null, tierVerified: false };
  return null;
}

export function prepaidOf(p) {
  const b = (p?.billing || []).find(x => x.type === 'balance' && x.unit === 'USD' && finite(x.amount));
  return b ? Number(b.amount) : null;
}

/** Compact Grok text: meters when reported; never a bare "$0" or invented tier. */
export function grokSummary(p, windowText) {
  const s = subscriptionOf(p);
  const head = s?.tierVerified && s.tier ? `Subscription (${String(s.tier).replace(/[^\w .+-]/g, '').slice(0, 30)})` : 'Subscription';
  const meters = (p.windows || []).map(windowText);
  const prepaid = prepaidOf(p);
  const parts = meters.length ? meters : [head];
  if (prepaid != null) parts.push(`${usd(prepaid)} prepaid`);
  else if (!meters.length) parts.push('quota not reported');
  return parts.join(' · ');
}

/** Labelled facts for drill-downs and full reports: auth context, tier, quota, prepaid. */
export function grokFacts(p) {
  const s = subscriptionOf(p);
  const quota = p.quota || {};
  const tier = s?.tierVerified && s.tier ? String(s.tier).replace(/[^\w .+-]/g, '').slice(0, 30) : 'not reported';
  const period = quota.period ? ` (${quota.period === 'week' ? 'weekly' : 'monthly'} period${quota.resetAt ? ` ends ${shortDate(quota.resetAt)}` : ''})` : '';
  const prepaid = prepaidOf(p);
  return [
    'Auth: Grok CLI subscription',
    `Tier: ${tier}`,
    `Quota: ${p.windows?.length ? 'reported' : 'not reported'}${period}`,
    `Prepaid: ${prepaid == null ? 'not reported' : usd(prepaid)}`,
  ];
}

export function shortDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return d.toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + ' UTC';
}
