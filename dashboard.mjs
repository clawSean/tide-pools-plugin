/** Compact presentation only. Collection and full/JSON reports remain authoritative. */
import { VERSION } from './version.mjs';
import { subscriptionOf, grokSummary } from './presentation.mjs';
const safe = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replace(/[\[\]*_`\r\n]/g, ' ');
const number = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
const isLocal = p => /^(local-|mlx|ollama|nadirclaw)/.test(p.provider);
const hasMeter = p => p.status === 'measured' || p.windows?.length || p.billing?.length ||
  p.openrouter?.credits || p.openrouter?.key;
const label = p => safe(String(p.displayName || p.provider || 'Unknown').replace(/\s+\[.*$/, ''));
function names(rows) {
  const counts = new Map();
  for (const p of rows) counts.set(label(p), (counts.get(label(p)) || 0) + 1);
  return p => {
    const base = label(p);
    if (counts.get(base) < 2) return base;
    const id = p.profileId?.replace(/^[^:]+:/, '') || p.label || p.instanceId || 'account';
    if (safe(id) === base) return base;
    return `${base} · ${safe(id)}`;
  };
}
function metrics(p) {
  if (subscriptionOf(p)) return grokSummary(p, w => `${safe(w.label)} ${w.leftPercent ?? '?'}% left`);
  // OpenRouter purchased credit is money: show dollars, never credit percentages.
  const openrouter = p.provider === 'openrouter';
  const parts = (p.windows || []).filter(w => !openrouter).map(w => `${safe(w.label)} ${w.leftPercent ?? '?'}% left`);
  if (p.openrouter?.credits?.balance != null) parts.push(`$${Number(p.openrouter.credits.balance).toFixed(2)} account credit`);
  const key = openrouter && (p.windows || []).find(w => w.label === 'key-limit');
  if (key && Number.isFinite(Number(key.remaining)) && Number.isFinite(Number(key.limit)))
    parts.push(`key $${Number(key.remaining).toFixed(2)} of $${Number(key.limit).toFixed(2)} left`);
  for (const b of p.billing || []) {
    if (b.type === 'balance') parts.push(b.unit === 'USD' ? `$${number(b.amount)}` : `${number(b.amount)} ${safe(b.unit)}${b.label ? ` ${safe(b.label)}` : ' balance'}`);
    else if (b.type === 'budget') parts.push(`${number(b.used)} / ${number(b.limit)} ${safe(b.unit)} used`);
  }
  if (!parts.length && p.openrouter?.key) parts.push('Key budget available in /tidepools openrouter');
  if (p.provider === 'github' || p.service === 'github') parts.push('REST rate limit only; not billing');
  return parts.join(' · ') || 'Measurement available in full report';
}
function section(title, rows, rich) {
  if (!rows.length) return '';
  const body = rows.map(row => `- ${row}`).join('\n');
  return rich ? `<details><summary>${safe(title)}</summary>\n\n${body}\n\n</details>` : `**${title}**\n${body}`;
}
function dashboardLink(p) {
  // Metadata can include external values; never allow markup or non-HTTP links.
  try {
    const url = new URL(p.dashboard);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return ` · [dashboard](${url.href.replace(/[()]/g, c => c === '(' ? '%28' : '%29')})`;
  } catch { return ''; }
}
export function formatDashboard(snapshot, { rich = false, theme = 'tide' } = {}) {
  const all = snapshot?.providers || [];
  const local = all.filter(isLocal);
  const hosted = all.filter(p => !isLocal(p));
  const attention = hosted.filter(p => p.error || (p.serviceScoped && !['measured', 'dashboard'].includes(p.status)));
  const measured = hosted.filter(p => !attention.includes(p) && hasMeter(p));
  const unmetered = hosted.filter(p => !attention.includes(p) && !measured.includes(p));
  const models = measured.filter(p => !p.serviceScoped);
  const services = measured.filter(p => p.serviceScoped);
  const name = names(hosted);
  const title = theme === 'plain' ? '📊 Provider Quota Board' : `🌊 Tide Pools ${VERSION}`;
  const lines = [`### ${title}`, `${measured.length}/${hosted.length} hosted entries measured · ${attention.length} checks need attention · ${unmetered.length} not metered`];
  const warnings = (snapshot.adapterResults || []).flatMap(r => r.warnings || []);
  if (warnings.length) lines.push(`⚠️ Partial discovery: ${warnings.map(safe).join('; ')}`);
  if (!all.length) lines.push('No provider usage data found (credentials/scope may be missing).');
  // A collapsed meter must not hide exhausted or low quota windows.
  const low = measured.filter(p => p.windows?.some(w => w.leftPercent != null && w.leftPercent <= 10));
  if (low.length) lines.push(`⚠️ Low quota (≤10% left): ${low.map(name).join(', ')}`);
  lines.push(section(`⚠️ Needs attention — ${attention.length} checks`, attention.map(p =>
    `${name(p)}: ${safe(p.error || p.summary || 'Measurement unavailable')}${dashboardLink(p)}`), rich));
  lines.push(section(`🛰️ Model quotas — ${models.length} measured`, models.map(p => `${name(p)}: ${metrics(p)}`), rich));
  lines.push(section(`🧾 Service balances — ${services.length} measured`, services.map(p => `${name(p)}: ${metrics(p)}`), rich));
  const groups = new Map();
  for (const p of unmetered) {
    const key = `${label(p)}:${p.dashboard || ''}`;
    const group = groups.get(key) || { p, count: 0 };
    group.count++; groups.set(key, group);
  }
  lines.push(section(`⚪ Not metered — ${unmetered.length} entries (not errors)`, [...groups.values()].map(({p, count}) =>
    `${label(p)}${count > 1 ? ` ×${count}` : ''}${dashboardLink(p)} · /tidepools ${safe(p.service || p.provider)}`), rich));
  if (local.length) lines.push(`${local.length} local profiles · no hosted credit meter`);
  lines.push('Details: `/tidepools <service>` · /tidepools all · /tidepools json');
  lines.push(`Checked ${safe(snapshot.generatedAt || 'time unavailable')} · ${all.length} entries`);
  return lines.filter(Boolean).join('\n\n');
}
