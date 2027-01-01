# Provider catalog and readiness

Run `pnpm doctor` to inspect configuration offline. The default mode generates examples. Only `PC_SCOUT_MODE=live` enables provider network calls. For a narrow probe, set that environment variable on the server and run `pnpm --filter @pc-scout/server doctor --provider=ebay-us`. This uses real quota when configured. Never put secrets in the command line, issue tracker or test fixtures.

| Readiness | Meaning |
| --- | --- |
| disabled | Explicitly excluded, including the two paid placeholders |
| fixture_only | No live adapter. Examples can appear in demo mode only |
| needs_credentials | A live adapter has missing required configuration |
| ready | A live request can be attempted. Availability remains unverified |

In fixture mode the doctor reports ready sources as `unprobed`. In live mode it distinguishes `empty` (no adapter rows), `rejected` (normalization rejected every row), `failed` (request or parsing failed), and `usable` (one or more valid normalized offers). A sample request tests one path at one point in time. It cannot establish overall recall or marketplace reliability.

## Retailer access and reproducibility

The [PC-16 register](SOURCE_VERIFICATION.md) covers 59 retailer profiles. Operators must explicitly scope a no-cost route with permission for collection, comparison and history. A key alone does not enable a retailer. The former automatic Shopify guesses have been retired. No retail profile ships with live verification. The ordinary doctor labels a profile without an approved route as fixture-only. Inspect the precise access reason without sending requests with `pnpm --filter @pc-scout/server exec tsx src/retail-check.ts`.

## Historical baseline

At PC-01, the 129 regional, city, community and storefront registrations include 51 with network code, 76 demo-only and two disabled. The 51 consist of five eBay markets, MercadoLibre Argentina, Best Buy, 20 Craigslist city feeds, nine Reddit communities, four deal feeds and eleven potential Shopify storefronts. These are code counts. Many endpoints are still unverified and some may refuse access or yield no usable rows.

## Marketplace configuration and limits

### eBay Browse

Set `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET` in the server environment using a production keyset with Browse access. The app requests its own application token on demand, reuses the grant across regions, refreshes before expiry and retries once on a 401. The legacy `EBAY_OAUTH_TOKEN` variable is no longer read. Authenticated response bodies bypass the shared page cache.

The five adapters send separate US, GB, DE, AU and CA marketplace headers. Query terms and buying options are requested from Browse. The adapter reads at most five pages of 200 summaries per source within the caller's limit, using local offsets and deduplicating item IDs. On a later request error, it retains earlier rows. A single search cannot guarantee complete auction coverage.

Auction rows keep an explicit current bid, bid count, deadline and buy-now price when supplied. For an item with both options the displayed offer uses the current bid when present. The adapter records the cheapest reported shipping option in the offer currency. An unavailable estimate stays unknown. This does not include any unquoted taxes, duties or other fees. A reported item location does not guarantee delivery to the searcher. A seller feedback score is not treated as a count of reviews.

Official references for validation are the [Browse search API](https://developer.ebay.com/develop/api/buy), [buying option filters](https://developer.ebay.com/api-docs/buy/static/ref-buy-browse-filters.html) and [authorization guide](https://developer.ebay.com/develop/guides/sell/authorization). Production access, regional query behavior, shipping charges and listing completeness remain unverified. Offline tests use mocked summaries and grants only.

### Community listings

The adapters request a scoped keyword search when terms are available. They use explicit sale markers or deal forums and a single unambiguous price in the subject or body. They skip conflicting asks, budgets, closed sales, old prices and wanted posts. An unqualified dollar sign is interpreted only in a US or Canadian community. Unsupported currencies and formatting are omitted. Parsed offers link to the public post, without storing the post body or author identity. Check the original post for stock and terms. Availability, permissions and the accuracy of any particular community listing require separate verification.

## Research backlog

The tables below are integration candidates and hypotheses, including prospective cost and access routes. Check current permissions, terms, endpoint behavior, normalization and evidence before marking coverage. The runtime registry and live probe results determine current availability.

## 1. Global marketplaces & auctions

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| eBay (US/GB/DE/AU/CA/FR/IT/ES) | T1 Browse API | `free_key` | Five registered regions use Browse, with other regions pending. Production keyset and permissions required. |
| eBay Feed API | T0 bulk | `free_key` | Hourly/daily item feeds per category — poll once, serve locally. The "data warehouse" path. |
| MercadoLibre (AR/MX/BR/CL/CO) | T1 public REST | `free_open` | `api.mercadolibre.com/sites/{site}/search` — open, generous, structured. |
| AliExpress | T0 approved merchant file | separate license | No affiliate requests enabled. |
| Allegro (PL) | T1 REST | `free_key` | Free OAuth app. |
| TradeMe (NZ) | T1 REST | `free_key` | Free dev key. |
| Tradera (SE) | T1 SOAP/REST | `free_key` | Free key. |
| Rakuten (JP/global) | T1 | `free_key` | Free application id. |
| OfferUp | T2 backend GraphQL | `free_open` | Used/local, strong on desktops. |
| Mercari (US/JP) | T2 backend JSON | `free_open` | Access requirements need verification. |
| Facebook Marketplace | — | — | `restricted` — login-walled. Ships disabled. |
| Bonanza | T2 backend JSON | `free_open` | |
| eBid | T5 RSS | `free_open` | |

## 2. Classifieds (the used / broken long tail)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| **Craigslist** × ~90 cities | T5 RSS (`?format=rss`) | `free_open` | Officially published feeds. One adapter × N cities = N providers, free. Huge for whole PCs and for-parts. |
| Kijiji (CA) | T2 backend JSON | `free_open` | |
| Gumtree (UK/AU) | T2/T7 | `free_open` | |
| Leboncoin (FR) | T2 `api.leboncoin.fr/finder/search` | `free_open` | Rich structured payload. |
| Kleinanzeigen (DE) | T2 backend JSON | `free_open` | |
| Marktplaats (NL) | T2 backend JSON | `free_open` | |
| Wallapop (ES) | T2 public-ish JSON | `free_open` | |
| Subito (IT) | T2 backend JSON | `free_open` | |
| Blocket (SE) / Tori (FI) / DBA (DK) / Finn (NO) | T2 backend JSON | `free_open` | |
| OLX (PL/BR/IN/PT/RO) | T2 backend JSON | `free_open` | |
| Avito (RU) | T2 | `free_open` | Off by default (region). |
| Jiji (NG/KE/GH) | T2 backend JSON | `free_open` | |
| Anibis / Ricardo (CH) | T2 | `free_open` | |
| Willhaben (AT) | T2 | `free_open` | |

## 3. Reddit & community swap (free, high-signal)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| **Reddit** — r/hardwareswap, r/buildapcsales, r/hardwareswapuk, r/bapcsalescanada, r/hardwareswapeu, r/homelabsales, r/mousemarket, r/monitorsales, r/AVexchange | T1 JSON / OAuth app | `free_open` (`.json`) / `free_key` (OAuth, higher limits) | One adapter × 9+ subs. Flair carries condition, titles carry `[USA-CA] [H] 3080 [W] PayPal`. Only unambiguous asks qualify. |
| Hardware Forums FS sections (Overclock.net, LTT, Anandtech FS) | T5 RSS / T7 | `free_open` | |
| eBay-adjacent Discord/FB groups | — | — | Not attempted; policy. |

## 4. Deal aggregators (free feeds, excellent price floors)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Slickdeals | T5 RSS | `free_open` | Per-category feeds. |
| OzBargain (AU) | T5 RSS/JSON | `free_open` | Clean JSON API, free. |
| HotUKDeals | T5 RSS | `free_open` | |
| DealNews | T5 RSS | `free_open` | |
| Reddit r/buildapcsales | (see §3) | `free_open` | |
| Camelcamelcamel | T5 RSS | `free_open` | Amazon price drops. |

## 5. Refurb / liquidation / surplus (the refurb + broken supply)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| **ShopGoodwill** | T2 backend JSON | `free_open` | Auction house for donated tech. Enormous for used/untested PCs. |
| GovDeals | T2 backend JSON | `free_open` | Government surplus — pallets of desktops. |
| Public Surplus | T2/T7 | `free_open` | |
| GSA Auctions | T1 open data | `free_open` | |
| Back Market | T3 Algolia | `free_open` | Public browser search key. |
| Apple Certified Refurbished | T2 JSON | `free_open` | |
| Dell Outlet / HP Renew / Lenovo Outlet | T2/T6 | `free_open` | |
| Newegg Refurbished | T2 backend JSON | `free_open` | |
| Amazon Renewed / Warehouse | T1 PA-API | `free_key`→`paid` at scale | Affiliate acct required; disabled until configured. |
| PCLiquidations / Discount Electronics / SystemLiquidation | T4/T6 | `free_open` | Refurb desktop specialists. |
| B-Stock / Liquidation.com | T7 | `free_open` | Pallet lots. |
| Swappa | T2 backend JSON | `free_open` | |
| Jawa | T2 backend JSON | `free_open` | Gaming-PC-specific marketplace. |

## 6. Retailers — new parts & prebuilts

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Best Buy | T1 Products API | key + explicit rights | Standard short-lived caching does not cover historical ingestion. |
| Woot | T1 Computers feed | key + explicit rights | Time-limited offers. No Prime or shipping assumptions. |
| Amazon US, Newegg, Walmart, AliExpress, Alibaba, Temu | T0 merchant data | separate license | Require seller-scoped, fixed offers. Product URLs and regional currencies are constrained. |
| Micro Center, B&H, Adorama, commercial suppliers and direct manufacturers | T0 or T6 | separate license | Feed or explicit same-origin sitemap and product paths. No private inventory endpoints. |
| PC builders and independent stores | T0/T4/T6 | per-store permission | Use a confirmed merchant feed, Shopify product feed, Woo Store API or approved sitemap. |
| Canada, UK, Germany, Australia | T0 | separate license | Regional feed profiles retain CAD, GBP, EUR and AUD. |

Each row describes supported input formats. The [source register](SOURCE_VERIFICATION.md) lists activation conditions, coverage gaps, tests and references.


## 7. Price-comparison engines (breadth multipliers)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Geizhals / Skinflint (DE/UK/AT) | T2 backend JSON | `free_open` | Deep structured part specs — also used as a **spec-enrichment** source. |
| PriceSpy / Prisjakt (Nordics/UK) | T2 backend JSON | `free_open` | |
| Idealo (DE) | T2 | `free_open` | |
| PCPartPicker | T7 | `free_open` | Rate-limited hard, polite crawl only. |
| Google Shopping | — | `paid` (SerpAPI) | Disabled by default per free-first policy. |

## 8. Storefront platforms

The [retail profiles](../packages/providers/src/catalog/retail-profiles.ts) define exact destination candidates. Their route options describe parser support. Never infer permission or platform choice from the host. Configuration is server-side. Active web routes enforce robots checks, refuse redirects and stop on access failures. A public search key, a page containing JSON-LD or a reachable backend does not grant collection or storage rights. BigCommerce, Magento, Algolia and other unimplemented transports remain research candidates.

## 9. Server / enterprise / bulk-parts specialists

| Provider | Rung | Cost |
|---|---|---|
| TheServerStore, UnixSurplus, ServerMonkey, Bargain Hardware (UK), ETB Technologies | T6/T7 | `free_open` |
| Natex, Server Part Deals | T4 Shopify | `free_open` |
| eBay saved-search server categories | T1 | `free_key` |

## 10. Explicitly excluded

| Source | Why |
|---|---|
| Facebook Marketplace, Nextdoor, private Discords | Login-walled; scraping them means credential use we won't do. |
| Anything behind CAPTCHA | No solving services, free or paid. |
| SerpAPI / Bright Data / Oxylabs paths | `paid`; disabled by default under the free-first policy. Disabled. |

---

## Adding a provider

Use `defineProvider({ definition, fetch })` in the matching catalog module. Supply an executable fetch callback that returns raw listings from an allowed endpoint via the shared HTTP runtime. Declare only verified native filters, region, cost, rate limits and required environment names. An omitted callback makes a source fixture-only. Keep samples free of real hostnames. Add offline contract tests covering empty and malformed responses. Register the source in the catalog, then validate it separately against permitted live data before claiming coverage.
