# Evidence inventory, 2027-01-01

Main `629ae38` after PR #44. This is a clean checkout measurement, with no operator DB, secrets, scopes or running collectors. It does not measure any private installation. Use the [build plan](../MASTER_BUILD_PLAN.md) for delivery gates.

## Reproduction

- Node 24.24.0, pnpm 10.33.0, frozen lock, `pnpm verify` passed 388/388. `pnpm --silent sources:check --json` enumerated 178 distinct IDs. BidProwl and OzBargain were unprobed, 27 required credentials or scope, 59 needed grant, 22 were file-only, 34 disabled and 34 demo-only. No reviewed direct retailer. Count attempted adapters, measured completions, usable matches and current stock separately.
- Counting non-null daily lows in 10,027 product-weeks across 12 bundled releases gave 68,376 of 70,189 possible cells, through December 27. Missing 1,813 cells are unknown. Latest record by ID yielded RAM 619, GPU 302, case 259, SSD 257, PSU 248, HDD 221, motherboard 197 and CPU 175. These 2,278 IDs are publisher references. The reference index found 2,129 valid GTINs and 2,263 maker/MPN keys by product, 5 shared GTINs, 4 shared maker/MPN keys, 18 ambiguous and 56 revised IDs. These populations can overlap. This is identifier availability, not measured matching accuracy.
- `bundleCatalog()` accepted 209 out of 210 January 1 TechFuelHQ lines. One conflicting drive was excluded. Source labels mix DDR4 with DDR5 and SATA with NVMe. Never derive a subtype from the publisher bucket. The [archive](MARKET.md) exposes only the 26 newest valid downloaded weeks alongside the bundle. Daily catalog and market releases are outside inventory backups.
- Unique IDs in the two web assets reproduced 968 government lots and 2,000 Blender submissions. Current-or-final bids on entire lots do not prove settlement. The 2,000 submissions are selected out of 202,203 qualifying source records according to the prior extractor run. Rechecking robots denied automated snapshot download. A larger import needs a permitted local CC0 ZIP or publisher approval.
- The initialized personal ledger has zero offers, product decisions or observations. Prior temporary probe counts, examples, search previews and synthetic load tests contribute zero. There is no defensible denominator for world market coverage.

## Collection paths and failure modes

| Boundary | Finding and consequence | Work |
|---|---|---|
| Registry → transport | The [retailer](SOURCE_VERIFICATION.md), [secondary](SECONDARY.md) and [community](CLASSIFIEDS.md) registers describe the permission gaps. US live access out of the box covers only targeted surplus searches. OzBargain has personal-use restrictions. The eBay five-page ceiling, limited detail calls, Woot quota and retailer sitemap and variation budgets can truncate output. Never raise an upstream quota by splitting jobs. | 42, 50, 53 |
| HTTP → engine → latest listing | Provider completion can coexist with truncation. The ledger excludes mixed local cache replays but partial evidence was lost in lifecycle, alert and valuation reads. HTTP intermediaries and display timestamps also require scrutiny. | 42, 48 |
| Saved work → storage | Local leases, checkpoints, retry and rolling limits exist. A bad saved row can stop a due pass. Search start is a freshness lower bound. There is no common timeline of publication, verification, last change and retrieval. A rollback leaves no committed provider measurement. | 48, 49, 52 |
| Normalization → product | Cross-provider links require GTIN or structured manufacturer + MPN. Seller SKU is local. Explicit lot fields, title-only pack evidence, conflicting identifiers, RAM geometry, refurbished condition and suffixes need adversarial review. Unknown units or stock can invalidate comparisons. Human review, reversibility and independent labels remain necessary. | 47, 51, 54 |
| Database → API → UI | 31 part categories and 354 schema fields do not measure populated specs. Source status samples 20,000 attempts in 30 days. Quality windows omit earlier uninstrumented reads. No combined matrix, age distribution, discovery trend or catalog price gap count. Raw seller names are intentionally dropped. No per-request result code is persisted. Do not substitute domains or run success for unique sellers or HTTP success. | 41, 43, 52 |
| Prices → presentation | Weekly inputs discard shop counts and launch context. Prior Sunday closes may add dates but can also revise a value already shown. Retailer files are isolated. GSA starting values without bids are omitted. No independently verified sale feed or complete tax and delivery coverage. | 40, 44–46, 54 |
| Growth → recovery | SQLite WAL has a single synchronous writer. History has a time index, but misses scan current titles. JSON snapshots repeat evidence. Product and observation IDs have deletion floors. Full aggregation, retention, cold restart, concurrent backup and long-term history beyond the in-memory market window need measurement. | 52, 55–57 |

## Source decisions

The estimates below are publisher rows or bounded preliminary reads, before identity and duplicate checks. Do not sum them. Preserve exact licenses with any derivative and document rejected rows, attribution, retrieval dates and the tested refresh procedure.

| Route | Opportunity and blocker |
|---|---|
| [CostInflation](https://huggingface.co/datasets/costinflation/nvme-ssd-prices-raw-dataset-2026) | Public CC0 files for DDR5, NVMe and HDD. US ZIP observations repeat across geography. Distinguish product labels, identical prices, snapshots and dated sample counts. No retailer or purchase implied. |
| [ENERGY STAR](https://data.energystar.gov/) | Seven EPA tables returned 9,262 certification IDs on preliminary inspection, including family names and multi-value codes. Use bounded public JSON, check each dataset's metadata against [EPA terms](https://edg.epa.gov/EPA_Data_License.html). Older CSV access returned 410. |
| [1TB.us](https://1tb.us/data/) | The earlier access challenge cleared in a later policy check. Published 6,543 historical rows, eight retail sources, plus an overlapping latest file under CC BY 4.0. Recheck access on refresh, stop on challenge. |
| [Pricify](https://github.com/pricify-ai/pc-hardware-prices) | No newer release at review. Up to 3,211 prior closes beyond overlapping dates need review. Broader store-level inventory needs publisher permission. |
| [TechAPI](https://github.com/GetTechAPI/TechAPI) and [TechFuelHQ](https://github.com/iBlessi/pc-builder-parts) | Inspect cited chip fields and compatibility data independently. Keep ShareAlike derivatives separate. No price reconstruction from removed affiliate fields. BuildCores reuse needs commercial authorization for restricted records. |
| [TrustedParts](https://www.trustedparts.com/en/docs/api) | Authorized distributors, stock and price breaks. Need API credentials and written confirmation of permitted display, archival and comparison scope. Validate order quantities and packaging. No approved volume. |
| [SAM.gov](https://sam.gov/fpds) | Award data requires access and may combine equipment and services. Only explicit unit lines with currency, date, award status and quantity can support procurement comparisons. No retail sale inference. |
| Existing US and international sources | See [activation requirements](ACQUISITION.md) for eBay credentials and rights, GSA key, retail grants, approved classifieds, restricted marketplaces, auctions and licensed refurbisher exports. UK and US consent-only lookups cannot populate a warehouse. No unrestricted seller-feed access was demonstrated. |

Measure new providers with `sources:check` in offline mode first. Review each approved endpoint against local policies and recorded budgets before a targeted request. A license on a dataset does not grant access to its underlying storefronts.
