# Running and checking live collection

A clean server starts in demo mode. For an authorized personal check, set `PC_SCOUT_MODE=live` on the server and restart it. Narrow the search by market and format. To retain repeated observations, use a private persistent database, enable `PC_SCOUT_SCHEDULED=1` and explicitly enable the [saved search](SCHEDULED.md). No other provider is substituted if a selected source fails.

## Choose the route

| Need | Live search settings | Limit |
|---|---|---|
| US surplus | Use [GSA Auctions](GSA.md) only with an approved key. [BidProwl](BIDPROWL.md) collection is suspended. | Whole-lot bids only. Never infer settlement or per-unit prices. |
| Australian advertisements | Select OzBargain Computing, AU and Fixed. Use AUD. Choose PCs or a part category and optionally search title terms. | Recent community posts with uncertain stock. Prices may have changed. Check the linked post before relying on the offer. |
| Dated US component prices | **Market → Newegg catalog** and [daily refresh](DAILY_CATALOG.md) for the licensed TechFuelHQ publication. | Dated asking prices. No merchant access, stock verification or delivered totals. |
| US and UK retail | Use an explicitly approved [retailer route](SOURCE_VERIFICATION.md) for the scope and retention required. Individual [US](US_LOOKUP.md) and [UK](UK_LOOKUP.md) lookups have their own terms. | Zero reviewed direct retailer integrations on this installation. A price displayed in an external lookup does not enter history. |

### PC-50 access review · January 1, 2027

The offline doctor measured **178 registrations**, with one unprobed keyless route (OzBargain, personal use only), 27 requiring settings, 59 requiring grants, 22 file-only, 34 example-only and 35 disabled. No US collector in this registry had an approved and verified network path here. Earlier BidProwl reads do not authorize continued access. Licensed publications are tracked separately.

| Route | Evidence and remaining action | Potential gain |
|---|---|---|
| [eBay Browse](https://www.developer.ebay.com/api-docs/buy/static/buy-requirements.html) | No approved production client ID or secret. Confirm comparison and historical retention rights before deployment. The [existing adapter](PROVIDERS.md) bounds pagination and opt-in detail calls per region. | Sixteen supported regions. Eligible variants and stock unknown without production results. |
| [GSA Auctions](https://gsa.github.io/auctions_api/basics) | No approved API key. One feed operation, no alternate pagination or private fallback. | US federal equipment lots with positive high bids. Exact eligible count unknown. |
| [Mouser Search](https://my.mouser.com/en/apihome/) | Requires an approved MyMouser key and permission for retention. Up to 50 results per call, 30 calls per minute and 1,000 daily. Preserve minimum orders and price breaks separately. | Distributor MPNs, quantity prices and availability. PC hardware subset unknown. |
| [DigiKey Product Information](https://developer.digikey.com/product-details/product-information) | Private access, no grant. The cited plan lists 1,000 requests per day and 120 per minute. Verify the assigned plan, market, storage and comparison rights. | Components, traceability and product-change evidence. No verified row estimate. |
| Regional retailers | No grant supplied for any configured [profile](SOURCE_VERIFICATION.md). Each host, region, currency, route, path and expiry requires approval. | Approved feeds could identify seller-specific variants. Path or SKU overlap must be measured first. |

## Verify a source

From the repository root, run the first command to check configuration without requests, even in live mode. The second example uses a POSIX shell and contacts one provider without writing inventory. Use only a source whose query and access scope you accept.

```sh
pnpm --silent sources:check --json
PC_SCOUT_MODE=live pnpm --silent sources:check --provider=ozbargain --json
```

Omit `--json` for a human-readable report. Unrecognized arguments and duplicate selections stop before any network access. In configuration mode a ready adapter is unprobed. For a targeted live check the command exits successfully only on a usable sample from a network read. It distinguishes partial, rejected and empty samples, HTTP status failures, timeouts, layout errors, access policy blocks and other failures without echoing raw responses or exception messages. A probe does not run a full shopper query or certify retailer availability.

In JSON, `sourceRows` counts candidates seen, `extractionRejected` identifies early losses, `received` counts adapter output and `usable` counts normalized candidates passing stock and deadline checks. Missing counts are unmeasured. The Sources panel reports actual retained search outcomes separately.

## Review of the five prior keyless routes

- **OzBargain** publishes a [Computing feed](https://www.ozbargain.com.au/cat/computing/feed) on its [category page](https://www.ozbargain.com.au/cat/computing). The former general feed mixed non-hardware posts with computers and rejected bare Australian dollar prices. The dedicated adapter checks [robots](https://www.ozbargain.com.au/robots.txt) before reading this one feed, matches keywords locally, and keeps only a single AUD price and title evidence. It ignores descriptions, handles, comments, third-party images and redirects. Use for personal, noncommercial checks under the [published conditions](https://www.ozbargain.com.au/wiki/help:terms). It skips flagged, expired, future, ambiguous, conditional and 72-hour-old posts. This age ceiling is a local selection rule, not an advertised expiration. No price in a RAM post marked out of stock is promoted to a current offer.
- **Slickdeals** explicitly excludes `/newsearch.php?*rss=*` in [robots.txt](https://slickdeals.net/robots.txt). No search request was made.
- **HotUKDeals** returned HTTP 404 with HTML on the former `/rss/search?q=pc` route. There is no approved replacement in the registry.
- **DealNews** declares a two-second [crawl delay](https://www.dealnews.com/robots.txt) that PC Scout cannot coordinate across processes. Its [RSS conditions](https://www.dealnews.com/pages/rss.html) also limit feed modification. The collector did not request a feed.
- **MercadoLibre Argentina** [documents authenticated seller inventory](https://developers.mercadolibre.com.ar/en_us/net/items-and-searches). That does not establish general keyword search or retention rights. The adapter no longer makes anonymous calls. Only operators with explicit free authorization for the MLA search endpoint and retained comparisons may set `MELI_ACCESS_TOKEN` and `PC_SCOUT_MLA_APPROVAL=search-and-history`. No token, permission or live response was available. The token must be managed outside PC Scout.

The three retired RSS entries are read-only in existing saved scopes. Other sources on those schedules can continue. Replace retired entries when editing a saved scope.

## Measured Australian check

The first diagnostic attempt failed after one request, before any feed rows were visible. A subsequent direct provider read succeeded. At 18:19:12 UTC on January 1 a complete PC search with only OzBargain selected used two requests (policy and RSS), no cached bodies and one page. Of 30 feed entries, 29 were excluded and one fixed laptop advertisement normalized and matched. The isolated SQLite file reopened with one run, one offer, one observation and one qualifying network match. Original AUD currency and posting time survived. Shipping and availability were unknown. The test database was removed. No merchant pages or purchase links were requested.

See [BidProwl measurements](BIDPROWL.md) for the separate four US searches. Historical auction bids, licensed local imports and example rows never count toward either set.

## What persists and what still needs access

| Evidence | January 1, 2027 measurement | How to keep it current |
|---|---|---|
| [Pricify](MARKET.md) | 68,376 daily lows across 2,278 product IDs, through December 27. No new week available. | Enable automatic checks on the live server or schedule the catch-up command. |
| [TechFuelHQ](DAILY_CATALOG.md) | 209 accepted catalog asks on January 1, including 20 DDR5 2×16 GB kits. | Schedule the separate daily command. Missing snapshots cannot be inferred. |
| [Auction history](PUBLIC_AUCTIONS.md) | 968 federal lots through December 30. Includes 144 added in January's publication. | Check and reconcile future publisher releases before updating. |
| [Live searches](SCHEDULED.md) | 11 US bids and one Australian advertisement survived reopening isolated databases. Temporary databases were removed. | Enable only specific saved searches. Run the server worker or the standalone command. Check [recent results](COVERAGE.md) for failures. |
| [US](US_LOOKUP.md) and [UK](UK_LOOKUP.md) checks | 20 USD prices from 30 US product results, four GBP prices from five UK results. | Each lookup requires consent. Results are discarded. |

Prioritize authorized [eBay Browse](PROVIDERS.md#ebay-browse) credentials for broader marketplace coverage, a [GSA key](GSA.md) for federal auctions and [scoped no-cost permissions](SOURCE_VERIFICATION.md) for commercial retailer history. Configure secrets locally. A working key by itself does not establish permission for retention.

[1TB.us](https://1tb.us/data/) lists downloadable price history for storage and memory. On January 1 its robots endpoint returned HTTP 403 with a Cloudflare challenge. No dataset request was attempted. Recheck published access or request a supported distribution from the publisher. Do not bypass the challenge.

## PC-71 · Direct market trials, January 1, 2027

A [single-source check](MARKET_TRIAL.md) exercises the normal transport, search, quality measurement, write and inventory read paths. The command opens a new temporary local database, closes it, reopens it, reconciles the measurements and deletes it. Only aggregate counts are printed. A private trial never enrolls the provider in automatic history.

**Australia.** [Little Bird Electronics](https://littlebirdelectronics.com.au/open-web) publishes a [free read-only API](https://littlebirdelectronics.com.au/help/public-api) for product searches and per-handle variants. A full-line comment in its [robots file](https://littlebirdelectronics.com.au/robots.txt) describes an HTML link tag. The policy parser now ignores markup in full-line comments while enforcing directives and rejecting markup on active lines. PC Scout checks policy before the request. All queries use the exact public origin, a bucket of one with 0.75 requests per second and no redirects or retries. There is no sign-in or account access.

The bounded private trial at 21:48 UTC for `SK M2 NVME` completed five requests (policy, one page and three variant documents). All five succeeded with no cache flags. Three fixed AUD asks normalized, matched, were written and were still verified active at reopen under the ordinary freshness policy. The trial had no partial, duplicate, rejected or unexplained rows. All three included identifiers. No transaction, delivery cost or US availability was established. Zero offers remain in an operator ledger from this trial. Earlier exploration of the same source is excluded from these counts.

The adapter reads at most three search pages of 25 products and eight detail documents. It checks handles, destination paths, variant counts and stock agreement before accepting per-option AUD prices. Prices include GST. Unknown condition and freight stay unknown. A parent price or numeric SKU is insufficient for variant identity. Storage adapters, SSD kits and conflicting capacities are withheld. An incomplete scan is flagged. This scope covers a subset of parts and peripherals.

Ongoing comparison or archival requires separately established permission. The regular `littlebird-au` profile uses [approved retail routes](SOURCE_VERIFICATION.md) with `api`, AU and AUD. Leave it unconfigured until coverage of the intended uses is confirmed. The temporary public reader is separate from the registry.

**US.** No approved eBay production credentials, authorized Best Buy API configuration or GSA key were present in this checkout. The CLI cannot infer a grant from a retailer name. Check the account's US data rights and no-cost limits before the US trial. Adafruit [requires prior permission for tracking](https://www.adafruit.com/products_api). GovAuctions [sets API access conditions](https://govauctions.app/terms) separately from public research files. No US direct retailer was verified here.
