# Tide Pools 🌊🦞

![Node.js](https://img.shields.io/badge/Node.js-20%2B-green)
![Tests](https://img.shields.io/badge/tests-offline-blue)

One OpenClaw command for local model profiles, API credits, subscription
allowances, and services whose usage still needs billing access or an adapter.
**Discovered is not measured; measured is not necessarily healthy.**

## Commands

- `/tidepools` — measured balances, provider accounts, and a compact gap list.
- `/tidepools fal` — one service (also `exa`, `claude`, `serpapi`, etc.).
- `/tidepools all` — every discovered entry, including failures and dashboards.
- `/tidepools --json` — full structured snapshot; treat it as private account data.
- `/quota_all` — the same commands with a plain heading.
- `node cli.mjs --format json --no-cache --no-enrich` — fresh CLI proof.

`--no-cache` bypasses both report and Claude-probe caches. Reports normally
cache for 45 seconds. `--no-venice` skips Venice. `--cache-ttl-ms N` overrides
report caching. Service filters select from the complete cached snapshot.
Chat commands intentionally do **not** mine session transcripts. CLI enrichment
is optional and is a local estimate, not authoritative billing.

## Inventory and credentials

- Public OpenClaw SDK: configured agent directories and read-only auth stores.
  No CLI/login wrapper, retired-directory scan, token refresh, or SQLite query.
- Known service environment variables and API-item metadata in accessible
  1Password vaults (when `OP_SERVICE_ACCOUNT_TOKEN` is present).
- Configured model services, external MCP names, and Twilio account settings.
- Optional extra named API-key fields in local reference configuration below.
- Unknown API item names and environment variables remain visible as unmapped
  entries. An integration's presence is not proof of a paid subscription.

Different account profiles remain separate. Shared/inherited native auth
profiles merge; service entries identify credential **sources**, not necessarily
unique billing accounts. Never sum their balances: two keys can share a wallet.
Local model profiles are counted separately from hosted credit meters.

Only recognized API items/fields are read. Website login passwords are not API
keys. Unknown services never receive credentials, and provider endpoints are
fixed first-party HTTPS URLs. Secrets, raw account responses, and error bodies
are not included in reports. Failed or incomplete inventory is visibly warned.
This is bounded discovery, not a scan of every arbitrary file or browser login.

### Additional API fields

Optional file: `$OPENCLAW_STATE_DIR/tide-pools-services.json` (default
`~/.openclaw/tide-pools-services.json`). Override with `TIDE_POOLS_SERVICES_FILE`.
It holds references only, **never plaintext keys**. Example:

```json
[
  {
    "service": "elevenlabs",
    "label": "Secondary API key",
    "ref": "op://YourVault/YourItem/API Key 2"
  }
]
```

Unknown service IDs and non-1Password references are not executed. Keep this
file and reports private. Metadata names may contain account identities.

## Measurements

| Source | What is measured |
| --- | --- |
| OpenAI/ChatGPT OAuth | Account-bound WHAM quota windows and credits |
| Claude OAuth | Subscription windows and extra usage when supplied |
| Claude setup token | Native CLI 5h/week/model quota events |
| Grok OAuth | Subscription context, prepaid balance, and included quota/tier only when reported |
| OpenRouter | Account credits plus current key budget/reset period |
| Venice | USD, Diem, bundled credits via read-only rate-limit API |
| SerpApi | Monthly searches, remaining allowance, reset |
| fal | Account credit balance; key needs `billing:usage:read` |
| ElevenLabs | Character allowance, usage, reset, per selected key |
| Browserless | Included/used/remaining units and billing-cycle reset |
| Rainforest | Available credit counters and reset |
| TinyFish | Wallet balance |
| Recraft | API credits |
| CoinMarketCap | Monthly API credits |
| Twilio | Configured account balance, shared channels deduplicated |
| GitHub | REST API rate window, **not** Actions/storage billing |
| Exa | Team credits; requires Team Management service-key access |
| Bright Data | Account balance; billing permission required, free tier separate |
| CoinGecko | Pro-plan usage endpoint; ordinary Demo access is insufficient |

Other discovered services stay in the gap list with dashboard links when known.
A missing adapter does not mean the provider has no API. No usage, balance,
health, or unlimited-credit claim is inferred from credential presence.
Endpoint references and gaps: [COVERAGE.md](COVERAGE.md).

### Claude setup-token exception

The OAuth usage endpoint requires `user:profile`, which setup tokens lack.
Claude Code emits `rate_limit_event.unifiedWindows` after a tiny inference,
including when inference is rejected for exhausted quota.

- Token on file descriptor 3, never argv/environment; isolated configuration.
- No tools, hooks, skills, MCP servers, persisted conversations, or ambient login.
- One Haiku turn, maximum one turn and `$0.05` budget per distinct token.
  This consumes subscription usage and can use enabled paid overage.
- Same-token aliases share one probe. Credential-isolated cache: two minutes.
- `TIDE_POOLS_CLAUDE_PROBE=0` disables inference-based probes.
- Extra-usage state is shown, but unavailable dollar balances are not invented.

Every other new service check is a read-only usage/account request. No searches,
media generations, purchases, top-ups, or billing-setting changes are made.

## Build, activation, and proof

```sh
npm run build
npm test
node cli.mjs --format json --no-cache --no-enrich
```

No dependency install is needed. The public OpenClaw SDK must be locally or
globally resolvable. The TypeScript entry contains pure JavaScript syntax;
`build.mjs` generates its runtime entry in `dist/`.

The command imports the asynchronous collector directly. It does not run a
shell, invoke the OpenClaw CLI, or block the Gateway with `execSync`.
OpenClaw can capture immutable plugin generations: **source edits and passing
tests do not activate the new command**. After building, use an explicitly
authorized plugin-only reload, inspect the receipt, then verify the actual
slash-command response. Local handler proof is not Telegram delivery proof.

Legacy adapters remain as tested standalone modules, but failed modern SDK
discovery no longer silently falls back to obsolete credential files. Legacy
source/lookback flags are accepted for parsing compatibility; they do not
replace account-scoped discovery or enable chat transcript mining.

## Architecture

- `command.mjs`: real async slash-command handler, filtering, safe failures.
- `adapters/sdk.mjs`: public SDK loading and configured agent discovery.
- `adapters/native-profiles.mjs`: read-only native profile inventory.
- `adapters/profile-usage.mjs`: account-bound provider probes.
- `adapters/service-{catalog,inventory,usage}.mjs`: service metadata and meters.
- `usage-core.mjs`: cache and report formatting; timestamps and explicit gaps.
- `test/`: offline fixtures and real handler/entry tests; no duplicated parser.

### Compact dashboard (2.3)

`/tidepools` shows measured coverage, attention counts and four closed disclosure
sections on rich-enabled Telegram accounts: Needs attention, Model quotas,
Service balances, and Not metered. Unsupported meters are not presented as
service failures. Low quota windows (10% remaining or less) and discovery
warnings stay visible above the disclosures. Balances are never summed across
accounts. Short labels are presentation-only; filters still accept full profile
IDs. `/tidepools all`, service/profile filters and JSON retain full details.
Other channels and rich-disabled Telegram get readable expanded text, without
HTML disclosure tags. `/quota_all` also uses the plain-text presentation.

### Model-first dashboard (2.4)
`/tidepools` shows hosted model profiles grouped by provider, including failed
checks. Buttons switch to Services, Attention and Unmetered, or refresh readings
in place. Service views paginate. Text alternatives: `/tidepools models`,
`/tidepools services`, `/tidepools attention`, `/tidepools unmetered`.
Local profiles appear in Unmetered; unknown is never reported as zero.

Model overview semantics: OpenRouter shows purchased credit in dollars, with a
warning when the per-key limit is at or below 10%. Grok shows
“Subscription · $0 prepaid” when its CLI subscription endpoint answers without a
quota; meters appear only when reported, and a tier only when the response names
one. A zero prepaid balance is not an exhausted subscription.

### Compact navigation (2.5)
Callback edits are plain text (no markdown). Single-account services fit on one
line; multi-account providers get a `▸` header. Views are exclusive: Services =
measured, Fix = login/key/billing access problems, Unmetered = dashboard-only,
paid-plan-required, rate-limited and local runtimes (collapsed to one line).
Models stays complete; meterless profiles collapse into one “No meter” line.
🔎 buttons open a per-service detail (reset times, key limits, Grok auth/tier/
quota/prepaid facts, dashboard link) with Back to the same view and page.
Refresh keeps the current page; re-tapping an unchanged view is not an error.
Version is single-sourced in `version.mjs`.

### Models keyboard and ordering (2.5.1)
The Models view keeps every profile and meter; its keyboard is exactly
🔎 Details · ☰ More · 🔄 Refresh, and the attention count stays in the header.
Details opens a provider picker (then a per-provider detail with Back); More
offers Services, Needs attention, Unmetered and Back. Providers follow the
selected agent's configured primary model, then its fallbacks, then
alphabetical order. Profiles follow the agent's stored auth order, then
`auth.order`, then lastGood (only when no explicit order exists), then name
and stable ID. Aliases (`openai-codex`, `x-ai`, `claude`, model alias names) are
normalized. Only non-secret selection metadata is kept; no usage telemetry or
"current" labels. Missing metadata falls back to alphabetical order.
