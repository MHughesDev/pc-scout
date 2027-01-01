# Daily US model prices

Open **Market → Model price history**. Search for `2x16GB`, select a capture day or open **View group history** on a graphics card. A GPU group can switch between board vendors. A memory group can switch between kits with different profiles. Compare the dated title and the method printed above it. A shorter title may omit the distinguishing suffix.

TechFuel HQ sampled a US Newegg affiliate catalog. An amount covers the whole listed item or kit in USD. Seller, condition, shipping, tax and current stock are unknown. The CSV supplies no common retailer item key across the seven series. This evidence does not enter inventory, alerts, valuation or transaction history.

## Measured January 1, 2027 publication

Adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) from Lowell K. Wood IV, TechFuel HQ. See the [dataset URLs, versions, attribution and exclusions](../apps/server/src/market/histories/data/README.md). Original observation CSV hashes are in each corresponding JSON file and API coverage row. The dates come from capture fields. Publication pages can have an earlier editorial modification time.

| Source | Comparison groups | Retained group-days | January 1 | Potential overlap on January 1 |
|---|---:|---:|---:|---:|
| Graphics cards | 8 | 320 | 8 | 8 |
| Processors | 22 | 230 | 20 | 0 |
| DDR5 kits | 9 | 342 | 8 | 0 |
| SSDs | 16 | 318 | 6 | 4 |
| Hard drives | 8 | 285 | 7 | 3 |
| Mini PCs | 25 | 256 | 22 | 0 |
| OLED monitors | 26 | 254 | 20 | 0 |
| **Total** | **114** | **2,005** | **91** | **15** |

The seven source files contained 2,719 rows. We excluded 701 discovery-only records, five SSD rows without a dated collection method and eight contradictory Kingston titles. No accepted group/day key was repeated. Accepted observations span 43 distinct UTC days from November 17 to January 1. There is no interpolation. An absent model or date gives no indication of whether stock ran out.

The [daily catalog](DAILY_CATALOG.md) shares one bundled date. Potential overlap requires the same date, category and cents plus equal or prefix-matching titles after normalization, with at least 48 letters or digits in common. The browser counts candidate observation rows only once. Short titles and changed spelling may hide further overlap. A prefix may also cover distinct models. The match cannot identify a retailer SKU. Never add the two sources to claim a unique listing count.

## Refresh

After installing the pinned dependencies, an explicit single-run check uses the command below. It makes no merchant requests.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/market/histories/cli.ts
```

On January 1 we reviewed the [terms](https://techfuelhq.com/terms/) and [robots policy](https://techfuelhq.com/robots.txt). TechFuel HQ permits automated access subject to that policy and asks for credited dataset links. The refresh checks robots first for all 14 fixed paths. Each of the seven pages must declare the exact free CC BY 4.0 dataset, matching CSV distribution, row count, SHA-256 and release day. The matching method label comes from the day's published index table. Only retailer-feed observations with that evidence are retained. Quotes, seller links, reference prices and calculated discounts are omitted.

- At most 15 requests per attempt, with two seconds between requests and a three-minute deadline. No automatic retry or redirect. Publication pages are limited to 2 MiB each, observation CSVs to 4 MiB and 20,000 rows each.
- Uses a private `catalog/histories` folder under `PC_SCOUT_MARKET_DIR` or the default market directory. An SQLite lease and one attempt per UTC day apply across CLI and worker. The catalog and histories checks respect one another's active leases and Retry-After delays. An HTTP cache receipt cannot advance last verification.
- An identical replay adds zero. A later seven-file set must preserve previously accepted days, identity fields, prices, titles and method versions. A same-day CSV revision, shortened history, conflicting group-day or changed method for a sealed row needs explicit review. The last good archive stays on disk. Input dates must agree across all files.
- A successful addition stages a checksummed, normalized JSON snapshot and atomically renames it under the lease. The local file is capped at 24 MiB. Reopening validates the archive against the bundled edition. A local checksum detects accidental changes and does not authenticate the publisher. Keep the folder private. An unreadable local archive returns an error until recovered.

January 1 preflight fetched the seven public pages and their seven CSVs after checking policy. All CSVs matched the publisher's checksums. Replaying the saved responses offline with cache markers produced 2,005 group-days, zero additions, no new verification and a skipped second attempt. This tested replay on the same publication. A later live edition has not yet been observed.

## Local API

`GET /api/market/histories?category=ram&q=2x16GB&date=latest` is read-only. Omit the date for all retained days or pass a UTC date. The `category` filter accepts gpu, cpu, ram, ssd, hdd, minipc or oled. Supply category and group together to retrieve an exact group. Order by `date` or `price` and page with `offset` in steps of 25. Counts by category and overlap cover the loaded release. The filtered count is `total`.

Run the offline release, storage and route tests from the repository root.

```sh
pnpm --filter @pc-scout/server exec node --import tsx --test test/price-series.test.ts test/price-history-store.test.ts test/price-history-routes.test.ts
```
