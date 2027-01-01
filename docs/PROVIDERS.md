# Provider catalog and readiness

Open **Sources** for per-provider setup, supported regions, retail grants and the last seven days of local activity. This view reads `GET /api/source-status` without outbound requests. It returns setting names only. After changing server settings, restart the server and refresh the view.

`GET /api/health` reports registered entries, enabled adapters with live fetch code and adapters with valid local configuration. Counts reflect grant expiry. They do not verify access. The matching-run count requires a completed search and provider read, a network request with no cached listing bodies, at least one match and stored observation, and no truncation, layout error, storage rejection or accounting discrepancy. Stock can be unknown. Reuse of a cached robots policy has no bearing on offer freshness. A failed configuration can coexist with earlier matching runs. A blank measurement means the ledger has no qualifying measurement rows in this window.

Run `pnpm sources:check` to inspect configuration offline even in live mode. A network probe requires both live mode and an explicit provider ID. The default mode generates examples. Only `PC_SCOUT_MODE=live` enables provider network calls. For a narrow probe, set that environment variable on the server and run `pnpm sources:check --provider=ebay-us`. This uses real quota when configured. Never put secrets in the command line, issue tracker or test fixtures.

| Readiness | Meaning |
| --- | --- |
| disabled | Explicitly excluded, including the two paid placeholders |
| fixture_only | No live adapter. Examples can appear in demo mode only |
| needs_credentials | A live adapter lacks a required setting or failed a local format or scope check |
| ready | A live request can be attempted. Availability remains unverified |

In fixture mode the doctor reports ready sources as `unprobed`. With a targeted live probe it distinguishes `empty` (no adapter rows), `rejected` (no candidate survived normalization, availability and deadline checks), `failed` (request or parsing failed), and `usable` (one or more valid normalized offers). A sample request tests one path at one point in time. It cannot establish overall recall or marketplace reliability.

See the [secondary market register](SECONDARY.md) for file-only coverage, supported regions and unresolved access gaps. Consult the runtime registry for capability.

## Measured acquisition routes · January 1, 2027

Check the [access audit](ACQUISITION.md) before enabling a schedule. The two free live adapters available on a clean install are [BidProwl](BIDPROWL.md) for US electronics auctions and OzBargain Computing for recent Australian fixed-price posts. They serve different filters and markets. For a reproducible terminal check, use `pnpm --silent sources:check --json`. The bare `pnpm doctor` command may invoke pnpm's own package manager diagnostic.

## Retailer access and reproducibility

The [PC-16 register](SOURCE_VERIFICATION.md) covers 59 retailer profiles. Operators must explicitly scope a no-cost route with permission for collection, comparison and history. A key alone does not enable a retailer. The former automatic Shopify guesses have been retired. No retail profile ships with live verification. The doctor reports access gaps as `needs_grant` and licensed local bindings as `file_only`. Inspect the precise access reason without sending requests with `pnpm --filter @pc-scout/server exec tsx src/retail-check.ts`.

## Marketplace configuration and limits

### eBay Browse

Set `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET` in the server environment using a production keyset with Browse access. The app requests its own application token on demand, reuses the grant across regions, refreshes before expiry and retries once on a 401. The legacy `EBAY_OAUTH_TOKEN` variable is no longer read. Authenticated response bodies bypass the shared page cache.

Sixteen Browse adapters send distinct headers for US, GB, DE, AU, CA, AT, BE, CH, ES, FR, HK, IE, IT, NL, PL and SG. The defaults are en-US, en-GB, de-DE, en-AU, en-CA, de-AT, nl-BE, de-CH, es-ES, fr-FR, zh-HK, en-IE, it-IT, nl-NL, pl-PL and en-US respectively. Set `EBAY_CA_LANGUAGE=fr-CA` or `EBAY_BE_LANGUAGE=fr-BE` for those alternate languages. A language header does not translate the query or ensure localized parsing. Query terms and buying options are requested from Browse. The adapter reads at most five pages of 200 summaries per source within the caller's limit, using local offsets and deduplicating item IDs. On a later request error, it retains earlier rows. A single search cannot guarantee complete auction coverage.

Auction rows keep an explicit current bid, bid count, deadline and buy-now price when supplied. For an item with both options the displayed offer uses the current bid when present. The adapter records the cheapest reported shipping option in the offer currency. An unavailable estimate stays unknown. This does not include any unquoted taxes, duties or other fees. A reported item location does not guarantee delivery to the searcher. A seller feedback score is not treated as a count of reviews.

A complete nearby pickup query needs one matching market, a postal code and a positive radius in kilometres. Only that market receives the postal code. The engine requires a reported distance for radius matches. Optional pickup does not establish a pickup-only restriction. Avoid broad live queries if your API approval or quota is region-specific. Use the region and provider filters.

Item detail retrieval defaults to off. Setting `EBAY_DETAIL_LIMIT` to an integer from 1 to 5 adds up to that many item reads **per selected marketplace** within the original deadline, plus any transport retries. These reads can supply lot count, original identifiers, English warranty aspects, condition notes, estimated inventory, reserve status and delivery restrictions. PC Scout keeps stock separate from the lot and avoids adding overlapping delivery quantities. Missing or failed detail does not establish a sale. Localized amounts prefer explicit original currency and amount. Rows with price display restrictions are skipped.

Official references for validation are the [supported marketplace table](https://developer.ebay.com/api-docs/buy/ref-marketplace-supported.html), [Browse schema](https://developer.ebay.com/api-docs/master/buy/browse/openapi/3/buy_browse_v1_oas3.json), [Browse search API](https://developer.ebay.com/develop/api/buy), [buying option filters](https://developer.ebay.com/api-docs/buy/static/ref-buy-browse-filters.html) and [authorization guide](https://developer.ebay.com/develop/guides/sell/authorization). Production access, regional query behavior, shipping charges and listing completeness remain unverified. Offline tests use mocked summaries and grants only.

### Community listings

The [classifieds and community guide](CLASSIFIEDS.md) covers approval, OAuth, retention, language, geography and price interpretation. Craigslist city entries are disabled. Reddit needs individual community approval and deletion handling. [GSA Auctions](GSA.md) has a separate key requirement.

## Research backlog

The tables below are integration candidates and hypotheses, including prospective cost and access routes. Check current permissions, terms, endpoint behavior, normalization and evidence before marking coverage. The runtime registry and live probe results determine current availability.

## 1. Global marketplaces & auctions

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| eBay Browse | T1 | `free_key` | Sixteen configured marketplaces. Requires approved production access. |
| eBay Feed API | T0 bulk | `free_key` | Hourly/daily item feeds per category — poll once, serve locally. The "data warehouse" path. |
| MercadoLibre (Argentina) | T1 REST | `free_key` | MLA keyword access and retention require an approved token and scope. Unverified. |
| AliExpress | T0 approved merchant file | separate license | No affiliate requests enabled. |
| Allegro (PL) | T1 REST | `free_key` | Free OAuth app. |
| TradeMe (NZ) | T1 REST | `free_key` | Free dev key. |
| Tradera (SE) | T1 SOAP/REST | `free_key` | Free key. |
| Rakuten (JP/global) | T1 | `free_key` | Free application id. |
| OfferUp, Mercari, Facebook Marketplace | — | restricted | Disabled. No automated access or file import. |
| Bonanza | T2 backend JSON | `free_open` | |
| eBid | T5 RSS | `free_open` | |

## 2. Classifieds (the used / broken long tail)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Craigslist | — | restricted | 26 disabled city directory entries. No RSS access assumed. |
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

## 3. Reddit and community swap

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Reddit | T1 OAuth | approved free quota only | Nine communities. See the access guide above. |
| Hardware Forums FS sections (Overclock.net, LTT, Anandtech FS) | T5 RSS / T7 | `free_open` | |
| eBay-adjacent Discord/FB groups | — | — | Not attempted; policy. |

## 4. Deal aggregators (free feeds, excellent price floors)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| Slickdeals | Disabled | Restricted | Search feed disallowed. |
| OzBargain (AU) | T5 RSS/JSON | `free_open` | Computing RSS only. See the access audit. |
| HotUKDeals | Disabled | Unavailable | Former URL returned HTML 404. |
| DealNews | Disabled | Restricted | Crawl delay and reuse rules. |
| Reddit r/buildapcsales | (see §3) | approved free quota only | |
| Camelcamelcamel | T5 RSS | `free_open` | Amazon price drops. |

## 5. Refurb / liquidation / surplus (the refurb + broken supply)

| Provider | Rung | Cost | Notes |
|---|---|---|---|
| GSA Auctions | T1 | free key | Unverified live availability. |
| ShopGoodwill, GovDeals, Public Surplus, B-Stock, Liquidation.com and additional auctions | T0 | restricted | Authorized local exports only. No private endpoints. |
| Back Market, manufacturer outlets and specialist refurbishers | T0 | restricted | Authorized local files. See [supported bindings](SECONDARY.md). |
| Amazon Renewed / Warehouse | T1 | paid | Disabled. |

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
