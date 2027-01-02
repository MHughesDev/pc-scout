# Historical US regional prices

In **Market → US regional prices**, search for a part or kit and optionally select a sample date and one of twelve ZIP markets. The range on a title covers only the filtered dates and ZIPs. Expand it to see each dated asking price and the ZIPs that reported it. For example, search for `FF4D532G6000HC30DC01`. Its 32 GB DDR5 kit title has a $489.99 ask in Clayton, Missouri (63105) on July 16, 2026. This is the whole package amount. Shipping and tax are unknown.

The first four fixed releases by the **CostInflation Team** are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). PC Scout retrieved them on January 1, 2027 and checked the license and exact CSV on each pinned revision. No merchant pages were requested. Each publication describes a prepared, quality-filtered research sample. It supplies no stable product ID, listing ID, seller, quantity available, exact capture time or transaction evidence. A common title can cover multiple variants. There is no guarantee a brand spelling is authentic. These data never feed live inventory, product links, sales, freshness, alerts or provider verification.

| Pinned source | Dates, 2026 | Original rows |
|---|---|---:|
| [DDR5 memory](https://huggingface.co/datasets/costinflation/ddr5-ram-prices-raw-dataset-2026/tree/3381bd2393d7f7dab3a9b13c22a968d320c51004) | Jul 13 – Aug 10 | 19,705 |
| [NVMe SSD](https://huggingface.co/datasets/costinflation/nvme-ssd-prices-raw-dataset-2026/tree/30050ecf5af992bde82876421f67fe4925145449) | Jul 13 – Aug 10 | 108,196 |
| [Internal HDD](https://huggingface.co/datasets/costinflation/internal-hdd-prices-raw-dataset-2026/tree/2713aff18a829f84176a82135a0d436c62af4155) | Jul 13 – Aug 10 | 12,765 |
| [Combined NVMe + HDD](https://huggingface.co/datasets/costinflation/122k-prices-ssd-vs-hdd-2026/tree/410c90716cb200525ff468b0f2ad00204f4cbd39) | Jul 21 – Aug 18 | 121,987 |

## Original four-source reconciliation

Of 262,653 input rows, **87,779** repeat the same category, literal title, reported package capacity and unit, date, ZIP and exact USD amount across two publications. The archive preserves both sources on a single observation. No rows were rejected. Combining equal observations across ZIPs yields the dated prices below. They describe listed prices, without implying independent sellers. No estimate of national market coverage is supported.

| Category | Literal titles | Dated prices | ZIP observations | ZIP observations without capacity |
|---|---:|---:|---:|---:|
| DDR5 | 226 | 2,772 | 19,705 | 1 |
| NVMe SSD | 1,053 | 18,971 | 138,802 | 5,381 |
| Internal HDD | 171 | 2,735 | 16,367 | 127 |
| Total | 1,450 | 24,478 | 174,874 | 5,509 |

Prices for different packages are never normalized into a single-device ask. Capacity describes the entire package and stays absent if unresolved, even if a title suggests a size. A multipack or memory kit can include several devices. Different prices on the same date remain distinct. All expected market-days were present per source. Missing titles on specific days provide no evidence of stock.

## Reproduce the four original releases

Python 3.11+ and its standard library suffice. From the repository root run `python3 scripts/regional_prices.py` for the eight filenames and pinned public download URLs. After checking current access policy, save those exact files to a private staging directory with the listed names. The converter reads only local files. It checks the SHA-256 of all four license cards and CSVs against [the manifest](../apps/server/src/market/regional/sources.json) before compiling each release. Changes in license, file contents, columns, dates, pricing, units, markets, row counts, duplicate cells within a publication or conflicting capacity on an identical title stop conversion.

```sh
python3 -B scripts/test_regional_prices.py
python3 scripts/regional_prices.py /path/to/staged/files
pnpm verify
```

The second command compares the entire generated content to the shipped archive. To regenerate the tracked files in a working branch, append `--write`. No private ledger files are touched. The four input CSVs occupy 90,449,686 bytes. The five price partitions, ZIP labels and provenance manifest total 691,504 bytes. Each partition contains rows of title, capacity (value and unit or null) and a series of points. Each point gives the day offset from July 13, integer US cents and two ZIP masks. Bits start at zero in ascending ZIP order. The first mask identifies evidence from the individual category file and the second identifies the overlapping storage release. This preserves day and market membership without copying a title into thousands of records. Unresolved capacities sort into the small SSD file for storage only.

## API

`GET /api/market/regional?q=DDR5%202x16GB&zip=63105&date=2026-07-16` serves a local page of up to 25 title histories. Other optional parameters include `category` (ram, ssd, hdd), `order` (recent or low), and `offset`. Unknown ZIPs and dates outside the panel fail validation. Valid but unmeasured combinations return an empty page.

`total` counts filtered titles. `observations` counts dated prices and `regionalObservations` counts ZIP observations within those filters, before pagination. `coverage` includes the full sample totals, dates, published revisions and ZIP labels. Each history point lists the matching ZIPs once and gives separate `provenance` ZIP lists per release. A ZIP present in both lists is one observation. A request never initiates an external download.

## PC-112 publication review

On January 1, 2027 (US Central), a read of the [CostInflation dataset catalog](https://huggingface.co/api/datasets?author=costinflation&limit=100) returned 56 entries. All four original revisions still matched the pins above. The separate [57-category research snapshot](https://huggingface.co/datasets/costinflation/what-things-cost-57-categories-12-us-zips/tree/71e27e63833199479d8f86ed09df18225dea240b) from the CostInflation Team includes DDR5, NVMe and internal drives across all twelve ZIP markets from July 21 through August 18, 2026. The narrower New York and Los Angeles comparison covers two of these markets during the same period. It was not downloaded or counted as an independent source of prices.

After checking [robots policy](https://huggingface.co/robots.txt) and [Hub request limits](https://huggingface.co/docs/hub/rate-limits), the review used one catalog request, one pinned CC0 license card and one CSV resolution with one download redirect. The 658,746,388 original bytes matched the linked SHA-256. See [the additional source pin](../apps/server/src/market/regional/panel-source.json). The CSV contains 1,861,051 rows, of which 140,637 are in scope and 1,720,414 are other categories. No retailer was contacted. The publication timestamp records the catalog revision date. It supplies no exact observation time.

## Additional DDR5 history

The mixed release adds **702 dated DDR5 package prices** and **4,746 ZIP observations** on August 11–18. The dated-price count combines ZIPs showing the same price for the same literal title on a day. These two counts describe the same evidence at different levels. DDR5 expands from 29 to 37 days. The full archive remains at 37 dates and twelve ZIP markets because both drive categories already covered this period. Thirty new literal RAM titles bring the total from 1,450 to 1,480. No independent sellers, verified stock, transactions or canonical products were created.

| Candidate group | Input rows | Withheld | Repeated ZIP observations | Additional ZIP observations |
|---|---:|---:|---:|---:|
| DDR5 | 18,650 | 28 | 13,876 | 4,746 |
| NVMe SSD | 109,193 | 0 | 109,193 | 0 |
| Internal HDD | 12,794 | 0 | 12,794 | 0 |
| Total | 140,637 | 28 | 135,863 | 4,746 |

Seven reviewed titles labeled DDR5 were entire systems or NAS appliances. The converter withholds their 28 observations. The other 140,609 rows join by category, unchanged title, reported capacity and unit, market, date and integer cents. All ZIP observations from July 21 onward in the original releases also appear in this mixed release. The converter proves that equality by consuming every matching ZIP bit exactly once. A missing or contradictory match stops processing. The 35,215-byte [extension](../apps/server/src/market/regional/ram-extension.json) stores only new memory points and binds the exact overlap to SHA-256 fingerprints of the original partitions with LF line endings. The server checks those fingerprints before using the compact representation.

The API now reports 403,262 accepted source rows across five publications. Of those, 223,642 repeat a ZIP observation already represented. A row in three releases contributes two repetitions. This leaves **179,620 ZIP observations** and **25,180 dated prices**. Within DDR5 there are 256 titles, 24,451 ZIP observations and 3,474 dated prices. The unresolved capacity count stays at 5,509. The coverage fields `outOfScope` and `rejected` distinguish unrelated categories and the mislabeled systems. Per-point `provenance.panel` gives the ZIPs present in the additional publication, including verified overlaps.

### Reproduce or roll back the extension

Use the first command to print two pinned URLs. After checking permissions, stage the original bytes as `panel.md` and `panel.csv` in a private directory. The second command streams the CSV locally and compares rebuilt content with the extension. No second copy of the original four releases is required.

```sh
python3 -B scripts/regional_prices.py --panel
python3 -B scripts/regional_prices.py --panel /path/to/staged/files
python3 -B scripts/test_regional_prices.py
pnpm --filter @pc-scout/server exec node --import tsx --test test/regional.test.ts
```

To regenerate after validation, append `--write` to the second command in a separate working branch. Check the reported changes and tests before merging the new partition with its matching source pin and route. To roll back, revert the PC-112 change as a unit. The five original partitions and market labels remain unmodified.
