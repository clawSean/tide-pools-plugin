# Tide Pools 🌊🦞

![Node.js](https://img.shields.io/badge/Node.js-20%2B-green)
![Tests](https://img.shields.io/badge/tests-offline-blue)

Account-aware provider quotas for OpenClaw. Setup-token Claude accounts use a
tiny, bounded CLI inference probe; other supported adapters use read-only APIs.

## Commands

- `/tidepools` — tide-themed report.
- `/quota_all` — plain report; accepts the same flags.
- `node cli.mjs --format json --no-cache --no-enrich` — inspect account rows.

Flags: `--no-cache`, `--no-enrich`, `--no-venice`, `--cache-ttl-ms N`,
`--lookback-hours N`. Chat commands accept `--json`; CLI uses `--format json`.

## Account coverage (2.1)

Modern OpenClaw stores credentials in its database, not `auth-profiles.json`.
Tide Pools uses the **public read-only auth SDK** and `openclaw agents list
--json` to discover profiles for every configured agent. Retired agent folders
are not scanned. Shared/inherited copies merge; different profiles and account
IDs remain distinct. The freshest credential wins for inherited copies of the
same OAuth account/profile. No token refresh, login, auth-order change,
keychain prompt, or direct database query is performed.

| Provider/auth | Measurement |
| --- | --- |
| OpenAI/ChatGPT OAuth | Per-profile WHAM quota windows and credits, with `ChatGPT-Account-Id` |
| Claude OAuth | Per-profile OAuth usage, including model-specific windows and extra usage |
| Claude setup token | Native CLI rate-limit events: 5h/week/model windows and extra-usage state |
| Grok OAuth | Per-profile SuperGrok billing, quota percentage when reported, prepaid balance |
| OpenRouter API key | Per-key credits and limits; account endpoint failure does not hide key data |
| Other providers/auth types | Explicit “no account-scoped quota probe” row |

Expired credentials and failed requests stay visible beside successful accounts.
A saved profile is **not** proof of working credentials. Missing usage is **not**
zero usage, unlimited quota, or another account's quota. Grok can return a valid
billing response while omitting its included-usage percentage.

### Claude setup-token quota recovery

The OAuth usage endpoint requires `user:profile`, which setup tokens lack.
Claude Code still emits **`rate_limit_event.unifiedWindows`** after inference,
including when the request is rejected for exhausted quota. Tide Pools uses
that native path, not the old `/usage` screen's local-session cost statistics.

- Explicit account token passed through **file descriptor 3**, never argv/env.
- Fresh isolated Claude config and working directory; no tools, hooks, skills,
  MCP servers, persisted conversation, ambient login, or profile switching.
- One Haiku turn (`Reply exactly OK.`), maximum one turn / `$0.05` budget.
  This consumes a small amount of subscription usage and can use paid overage
  if enabled on that account. No billing setting is changed.
- Same-token aliases share one probe. Results cache for **two minutes**;
  `--no-cache` forces a fresh probe.
- Extra-usage status/rejection reason is reported; dollar balances are not
  invented from rate-limit events.
- Set `TIDE_POOLS_CLAUDE_PROBE=0` to disable inference-based probes. Accounts
  remain visible with an explicit unavailable reason.

Requires a Claude Code version that emits `rate_limit_event` with
`unifiedWindows` (live-tested with `2.1.341`). Older versions may report only
one window or omit utilization; unknown values stay unknown. No CLI install or
upgrade is performed automatically.

JSON includes stable `instanceId`, `profileId`, owning `agents`, credential
**type**, quota windows, and errors. It never includes credentials. Account
labels can contain email addresses: treat reports as private account data.

## Legacy installations

If the current SDK cannot be loaded, legacy adapters remain available:
OpenAI and OpenRouter JSON credential files, Venice's optional Diem script,
Claude CLI `/usage`, and `openclaw status --usage --json` fallback. The fallback
always runs: one successful direct adapter must not hide another provider.
Attributed fallback accounts retain their identity.

`--anthropic-source auto|api|subscription` selects the **legacy** Claude source.
Chat commands default to `api` to avoid slow terminal automation. On modern
SDK-backed installations it does not override account-scoped discovery or
substitute an ambient Claude login.

The legacy CLI automation requires `claude` and `tmux`. Direct credential-file
adapters support their existing endpoint/environment overrides; modern native
profile probes use fixed first-party endpoints instead.

## Enrichment

Optional legacy JSONL enrichment shows local session token/cost estimates.
Those estimates are separate from provider quota and billing. It is not a
complete accounting source for SQLite-only transcript installations. Disable
with `--no-enrich` when only authoritative provider measurements are wanted.

## Installation and verification

Install/enable using your OpenClaw plugin workflow. The package registers
`tidepools` and `quota_all` with startup activation; enabling/reloading a plugin
requires operator authorization.

```sh
npm test
node cli.mjs --format json --no-cache --no-enrich
```

OpenClaw must be locally resolvable as a package or installed in the global npm
root. Discovery and API probes are read-only; Claude setup-token probes consume the
small inference request described above. No dependency installation is performed
by Tide Pools.

The command entry launches `cli.mjs` relative to its loaded entry. OpenClaw can
capture the plugin source in an immutable runtime generation, so editing the
configured checkout does not necessarily update the live command. After source
changes, use an operator-authorized plugin-only reload and verify its receipt;
rebuild compiled output first if the selected entry uses it. A local CLI/handler
test is not proof of the loaded command or Telegram client rendering. Verify the
actual slash-command response separately.

## Architecture

- `adapters/native-profiles.mjs`: SDK discovery and inherited-account merging.
- `adapters/profile-usage.mjs`: account-bound probes and safe result projection.
- `adapters/claude-rate-limits.mjs`: bounded native Claude quota stream + cache.
- `adapters/index.mjs`: native path plus fault-isolated legacy adapters.
- `usage-core.mjs`: cache, optional enrichment, text rendering.
- `test/`: synthetic offline account, failure, parser, and formatting tests.
