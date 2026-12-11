/** Setup-token quota fallback: Claude's account-bound rate_limit_event stream.
 * One tiny Haiku turn, no tools/hooks/MCP, no persistent conversation. Tokens
 * travel only over an inherited pipe; neither argv nor environment contains one.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const WINDOW_LABELS = { five_hour: '5h', seven_day: 'week', seven_day_sonnet: 'Sonnet week', seven_day_opus: 'Opus week', overage: 'extra usage' };
const TTL_MS = 120000;

export function parseRateLimitInfo(info) {
  if (!info || typeof info !== 'object') return null;
  const candidates = Object.entries(info.unifiedWindows || {});
  if (!candidates.length && info.rateLimitType) candidates.push([info.rateLimitType, info]);
  const windows = candidates.flatMap(([key, value]) => {
    if (!value || !WINDOW_LABELS[key]) return [];
    const pct = typeof value.utilization === 'number' && Number.isFinite(value.utilization) && value.utilization >= 0
      ? Math.round(value.utilization * 10000) / 100 : null;
    const resetAt = typeof value.resetsAt === 'number' && Number.isFinite(value.resetsAt) ? value.resetsAt * 1000 : null;
    if (pct == null && !resetAt && !value.status) return [];
    return [{ label: WINDOW_LABELS[key], usedPercent: pct,
      leftPercent: pct == null ? null : Math.max(0, 100 - pct), resetAt, status: value.status || null }];
  });
  const overage = {
    status: typeof info.overageStatus === 'string' ? info.overageStatus : null,
    reason: typeof info.overageDisabledReason === 'string' ? info.overageDisabledReason : null,
    active: typeof info.isUsingOverage === 'boolean' ? info.isUsingOverage : null,
  };
  if (!windows.length && !info.status && !overage.status) return null;
  const summary = [`Subscription: ${info.status || 'unknown'}`];
  if (overage.active) summary.push('Extra usage active');
  else if (overage.status) summary.push(`Extra usage ${overage.status}${overage.reason ? ` (${overage.reason.replaceAll('_', ' ')})` : ''}`);
  return { windows, summary: summary.join(' · '), overage, quotaSource: 'claude-cli-rate-limit-event' };
}

export function probeArgs() {
  return ['-p', 'Reply exactly OK.', '--output-format', 'stream-json', '--verbose',
    '--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.05',
    '--no-session-persistence', '--permission-mode', 'dontAsk', '--tools', '',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '',
    '--settings', '{"disableAllHooks":true}', '--disable-slash-commands',
    '--system-prompt', 'Reply OK. No tools.'];
}

export function runProbe(token, { spawnFn = spawn, timeoutMs = 25000 } = {}) {
  return new Promise(resolve => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tide-claude-'));
    fs.chmodSync(cwd, 0o700);
    const env = {};
    for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SYSTEMROOT']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    Object.assign(env, { CLAUDE_CONFIG_DIR: cwd, CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
    let child, timer, buffer = '', result = null, settled = false, bytes = 0;
    const finish = value => {
      if (settled) return; settled = true; clearTimeout(timer);
      // Only the fresh task-owned config directory is removed, never real CLI state.
      try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {}
      resolve(value);
    };
    try {
      child = spawnFn('claude', probeArgs(), { cwd, env, stdio: ['ignore', 'pipe', 'ignore', 'pipe'] });
      child.stdio[3].on('error', () => {});
      child.stdio[3].end(token);
      child.stdout.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 2 * 1024 * 1024) { child.kill('SIGKILL'); return; }
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          try {
            const event = JSON.parse(line);
            if (event.type === 'rate_limit_event') result = parseRateLimitInfo(event.rate_limit_info) || result;
          } catch {}
        }
      });
      child.on('error', () => finish({ error: 'Claude CLI unavailable' }));
      child.on('close', () => finish(result || { error: 'Claude CLI returned no account quota data (auth may need renewal)' }));
      timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    } catch { finish({ error: 'Claude quota probe could not start' }); }
  });
}

export async function probeClaudeToken(token, { bypassCache = false, run = runProbe, cacheDir } = {}) {
  if (process.env.TIDE_POOLS_CLAUDE_PROBE === '0') return { error: 'Claude quota probe disabled (requires a tiny inference request)' };
  const root = cacheDir || path.join(process.env.OPENCLAW_STATE_DIR || process.env.OPENCLAW_HOME || path.join(os.homedir(), '.openclaw'), 'cache', 'tide-pools');
  const key = createHash('sha256').update(token).digest('hex');
  const file = path.join(root, `claude-${key}.json`);
  if (!bypassCache) {
    try {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Date.now() >= cached.at && Date.now() - cached.at < TTL_MS && cached.result?.quotaSource === 'claude-cli-rate-limit-event') {
        return { ...cached.result, measuredAt: new Date(cached.at).toISOString(), quotaCacheHit: true };
      }
    } catch {}
  }
  const result = await run(token);
  const at = Date.now();
  if (!result.error) {
    try {
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify({ at, result }), { mode: 0o600 });
    } catch {}
  }
  return { ...result, measuredAt: new Date(at).toISOString(), quotaCacheHit: false };
}
