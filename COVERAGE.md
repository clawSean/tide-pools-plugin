# Billing endpoint coverage

Implementation evidence checked 2026-12-16. These are measurement boundaries,
not a claim that every credential has access. HTTP failures stay in the report.

| Service | Primary reference | Boundary |
|---|---|---|
| Exa | [Team Management spec](https://exa.ai/docs/team-management-spec.yaml) | `GET https://admin-api.exa.ai/team-management/credits`; enabled team + service key, not ordinary search key |
| SerpApi | [Account API](https://serpapi.com/account-api) | `/account.json`; free account request |
| fal | [Account billing](https://fal.ai/docs/platform-apis/v1/account/billing.md) | `/v1/account/billing?expand=credits`; `billing:usage:read` |
| ElevenLabs | [Subscription](https://elevenlabs.io/docs/api-reference/user/subscription/get) | `/v1/user/subscription`; one explicitly selected API key |
| Browserless | [Usage API](https://docs.browserless.io/overview/unit-consumption.md) | `/v1/account/usage`; numeric unit counters and cycle end |
| Rainforest | [Account API](https://docs.trajectdata.com/rainforestapi/account-api) | `/account`; projects counters only, never echoed API key |
| TinyFish | [Wallet](https://docs.tinyfish.ai/api-reference/wallet/get-wallet.md) | `/v1/wallet`; does not change reload/payment settings |
| Recraft | [User endpoint](https://www.recraft.ai/docs/api-reference/endpoints) | `/v1/users/me`; credits only, no identity payload |
| Bright Data | [Account balance](https://docs.brightdata.com/api-reference/account-management-api/Get_total_balance_through_API) | `/customer/balance`; free-tier credits are separate and not yet measured |
| CoinGecko | [API usage](https://docs.coingecko.com/reference/api-usage) | Pro `/api/v3/key`; requires eligible paid plan |
| CoinMarketCap | [API documentation](https://coinmarketcap.com/api/documentation/v1/) | `/v1/key/info`; monthly credit usage/limit |
| Venice | [Balances](https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits) | `/api_keys/rate_limits`; no inference needed |
| Twilio | [Accounts](https://www.twilio.com/docs/iam/api/account) | Account `Balance.json`; token paired with configured Account SID |
| GitHub | [Rate limit](https://docs.github.com/en/rest/rate-limit/rate-limit) | `/rate_limit`; REST core request budget only, no billing inference |

## Remaining adapter work

The catalog detects but does not yet quantitatively measure Brave, Perplexity,
OpenAI API billing, xAI API billing, Gemini API, NVIDIA, Jev, Juice, X API,
Hostinger, Serper, Firecrawl, Tavily, or arbitrary MCP service limits.
These rows say **usage not measured**, with a dashboard or adapter-needed label.
They must not be described as healthy or fully supported.

- [Brave rate limits](https://api-dashboard.search.brave.com/documentation/guides/rate-limiting): response headers can describe request limits; this version does not spend a search to obtain them.
- [Perplexity billing](https://docs.perplexity.ai/docs/getting-started/projects): project billing/admin portal, not a consumer subscription allowance.
- OpenAI/Grok subscription measurements do not measure their separate API billing.
- GitHub REST limits do not cover GraphQL/search resources or Actions/storage spend.
- Additional tools may be discoverable only through private local references;
  an unknown or unnamed account cannot be claimed as covered automatically.

Credentials are never refreshed, scoped up, or purchased automatically. Exa
service-key access, billing scopes, reauthentication, and paid-plan changes need
separate operator action. Browser dashboard scraping is not implemented.

## Management-credential gates

- [OpenAI usage cookbook](https://developers.openai.com/cookbook/examples/completions_usage_api)
  requires an Admin API key. A project inference key is not sufficient. This
  build does not read an old vault website/API credential as an Admin key.
- [xAI management billing](https://docs.x.ai/developers/rest-api-reference/management/billing)
  needs a management key and team ID; neither is inferred from a SuperGrok login
  or an ordinary inference API key.
