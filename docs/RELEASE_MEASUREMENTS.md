# Data coverage at the January 1, 2027 release

The clean checkout has **zero live listings**. The largest increase is in independently attributable reference data. The public editions can answer dated price and specification questions before a local collector runs. They cannot answer whether a specific store has a part in stock now.

The [opening audit](DATA_AUDIT.md) used Main `629ae38`. Reproduce the release check on this revision with the pinned pnpm version and Node 24. Run these commands from the repository root.

```sh
pnpm --silent sources:check --json
pnpm --filter @pc-scout/server exec node --import tsx bench/releases.mjs
pnpm verify
```

The release check calls the API handlers in-process with an empty, memory-only inventory and bundled files. It opens no network listener, requires no credentials, ignores the operator's downloaded editions and checks the same public measurements shown by the browser. To inspect a particular installation, open **Data health → Refresh measures**. For operational ages, rates, storage and backlog use **Collection**. In **Provider matrix** include empty entries and select a provider to inspect losses. **Specifications** divides populated fields by retained listings in each of 31 categories. No denominator means no rate.

## Price and transaction evidence

| Unit | Baseline | This release | Scope |
| --- | ---: | ---: | --- |
| Clean local products, listings, verified active, observations | 0 each | 0 each | No operator database supplied. |
| [Pricify](MARKET.md) publisher IDs | 2,278 | 2,278 | Eight categories, 20 store labels and 10,027 product-weeks. |
| Original non-null daily lows | 68,376 | 68,376 | October 5 through December 27, 2026. 1,813 possible daily cells have no low. |
| Additional prior-only Sunday lows accessible by date | 0 | 3,202 | Previously embedded in the files. Four revised closes stay separate and 55 identity changes are withheld. |
| [TechFuelHQ](DAILY_CATALOG.md) accepted US asks | 209 | 209 | January 1. One conflicting drive excluded. |
| [CostInflation](REGIONAL.md) dated title/price points | 0 | 24,478 | 1,450 literal titles and 37 dates. 174,874 ZIP observations after removing 87,779 overlapping entries. Do not add both levels. |
| [1TB.us](STORAGE_HISTORY.md) historical asks | 0 | 6,483 | 17 historical seller labels over 32 days, shipping included, tax excluded. Of 6,543 rows, nine duplicate, 31 inconsistent and 20 ambiguous rows were excluded. |
| Retailer item IDs on the latest 1TB.us day | 0 | 240 | Of 248 rows, 239 have unshared IDs, two share one identifier and seven remain unknown across eight retailers. |
| [HDDHunt](HDD_INDEX.md) daily tier lows | 0 | 1,320 | 120 days, 11 tiers, 18 missing dates, 1,287 medians. Three conflicting lows remain visible. The index supports 1,076 adjacent low comparisons. |
| [Government auction](PUBLIC_AUCTIONS.md) whole-lot bids | 968 | 1,013 | Six false positives removed, 51 new lots. Another 169 have only opening prices. |
| [BidProwl research](AUCTION_STATISTICS.md) cells | 0 | 178 | 154 regional and 24 family summaries. Not individual sales. |
| Verified paid transactions in a clean ledger | 0 | 0 | [Settlement proof](VALUATION.md) now requires an operator-checked document and reconciled charges. A digest cannot independently authenticate a receipt. |

Counting one row per original daily low, prior-only close, TechFuelHQ ask, collapsed CostInflation point and 1TB.us ask gives **68,585 → 102,748** accessible source-specific dated values. The increase is 34,163. Sources can overlap. This measure excludes ZIP multiplicity, tier indices, corrections, bids, opening prices, sale aggregates and all synthetic data. It is neither a unique market-wide price count nor a transaction count.

## Identification and technical fields

| Reference | Measurement | Interpretation |
| --- | --- | --- |
| Pricify keys | 2,129 valid GTINs by product and 2,263 maker/MPN combinations by product | 18 IDs have ambiguity and 56 revisions. One record can have both. |
| [Component records](COMPONENT_SPECIFICATIONS.md) | 18,552 rows, 16,254 with technical fields, 128,348 / 276,528 field slots | 46.4% across observed source-group fields. Gaps include 2,298 identity or date-only rows. |
| [EPA releases](ENERGY_STAR.md) | 9,262 certification IDs, 9,107 reported US, 384,723 / 572,416 cells | 67.2% includes metadata and conditional columns. Family certifications can span multiple products. |
| [PCI](PCI_IDS.md) and [USB](USB_IDS.md) | 43,006 / 43,056 PCI keys resolve, 24,017 / 24,017 USB keys resolve | 50 unresolved PCI parents, 636 equal numeric keys across namespaces. Controller names cannot verify a retail SKU. |
| [Storage summaries](STORAGE_MODELS.md) | 7,999 groups supported by 229,467 reports | 277,750 input rows less 1,228 conflicting rows, three repeats and 47,052 exclusions. 420 labels cover multiple sizes. No reliability inference. |
| [Display summaries](DISPLAY_MODELS.md) | 29,015 groups and 22,048 codes from 49,599 accepted reports | 28 bad codes excluded. Resolution present on 49,542, diagonal on 48,564. 1,778 codes have differing known sizes or resolutions. |
| [Benchmarks](BENCHMARKS.md) | 2,000 Blender submissions as before, plus 55 completed and 15 failed GPU trials in their own dataset | A full Blender release requires a permitted local ZIP. The importer measures overlap and avoids additive counting. |

All listed technical reference releases except the existing Pricify and Blender material are newly exposed in this expansion. The [identity regression](CATALOG.md) linked six of six compatible controls before and after. Incorrect merges fell from 12 to zero in 19 generated veto cases. This is a targeted regression result. There is no independently labeled production sample for precision or recall. Do not sum publisher IDs, certification families, probe groups, controller IDs and offers to claim unique products.

## Freshness and operational access

The registry has 178 IDs. The offline doctor on this release found 27 missing credentials or scope, 59 requiring grants, 22 file-only, 35 disabled, 34 fixtures and one unprobed entry. The latter is OzBargain with personal-use limitations. [BidProwl](BIDPROWL.md) was suspended following the access review. Before the conflict was recognized, one targeted search returned two usable candidates from a partial page of ten. No inventory was persisted. There is no evidence of a currently verified commercial live feed in this environment.

The source publication clock, collection clock, last verification and last observed material change now have distinct meanings. Cache reuse cannot renew verification. Network success is measured separately from correct extraction, completed jobs and active stock. Expiring auctions and overdue searches have priority within the shared budget. [Saved schedules](SCHEDULED.md) use persistent checkpoints, bounded lock retries and a lease. A process can still die between a request and its commit. Concurrent workers can reserve requests in a different order from their claims.

Automatic collection remains off by default. [Daily catalog](DAILY_CATALOG.md) and [storage](STORAGE_HISTORY.md) checks share reservations with their respective CLI commands and honor Retry-After. For approved live operation, select each with `PC_SCOUT_CATALOG_AUTO=1` or `PC_SCOUT_STORAGE_AUTO=1` in live mode. The weekly Pricify flag is separate. A later 1TB.us full history can recover missed dates. TechFuelHQ replaces its daily file and older dates may be lost. The local source report and dashboard never create credentials, grants, purchases or schedules.

## Measured capacity

[PC-55](SCALE.md) reopened a synthetic million observations and 100,000 listings with no losses. The schema 10 file occupied 1,176,211,456 bytes. At that size, the same-data median absent title search was 33.150 ms before and 16.402 ms after the ordered index change. Small searches regressed. The unpaired P95 reached 56.717 ms. The full health read took 4.56 s with both time axes. [PC-57](WORKER_CAPACITY.md) separately reopened 250,000 distinct synthetic products with 250,000 linked offers. Two local worker processes exercised 1,000 schedules. These tests are independent. The million-product, ten-million-listing and hundred-million-observation targets remain unvalidated. No distributed backend was deployed.

[Archive recovery](ARCHIVE.md) requires separate trusted state for an enrolled database and replay protection after erasure. The archive is optional. It does not protect pre-enrollment backups or delete old objects physically. Maintain private retention policies for backups, source licenses and the independent witness.

## Best next opportunities

These priorities favor sustainable US data. Yield is qualitative where the available population or retention rights are unknown. No provider fees were incurred. Operating burden excludes unquoted license fees.

| Priority | Coverage opportunity | Expected usable gain | Reliability | Effort and running cost |
| ---: | --- | --- | --- | --- |
| 1 | Enable approved licensed publication workers and retain validated daily snapshots | Recurring US dates for three existing series | High for dated values, no direct stock | Low effort and low request volume. Requires a persistent host and opt-in. |
| 2 | [eBay Browse](PROVIDERS.md) with approved production scope and retention | High potential for fixed asks, used hardware and active bids across regions | Strong source identity, variable seller detail | Medium integration effort. Requires `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, correct permissions and quotas. Costs depend on terms. |
| 3 | [Best Buy and direct feeds](SOURCE_VERIFICATION.md) | High value for comparable SKUs, stock and US retail | Strong if seller and variant IDs persist | Medium effort. Requires authorized host and retention scope, `BESTBUY_API_KEY` for the API and optional `PC_SCOUT_BESTBUY_BACKFILL=1`. Commercial costs unknown. |
| 4 | Authorized full Blender publication | Large benchmark gain, no current price gain | High for eligible workloads with compatible settings | Low importer effort, local storage and processing. Obtain permitted ZIP. Automated snapshot access is restricted. |
| 5 | [GSA Auctions](GSA.md) approved v2 key | Additional government lots and deadlines | Endpoint availability unverified | Low implementation effort. Requires `GSA_AUCTIONS_API_KEY` and an actual permitted response. |
| 6 | Settlement, distributor and historical seller feeds | Strongest path to true paid prices, unit costs and availability | Evidence-dependent | High reconciliation effort. Rights, volume, and terms require supplier agreements. |

No percentage of the total external hardware market is assigned to any source.
