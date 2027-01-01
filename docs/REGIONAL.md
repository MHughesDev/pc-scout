# Historical US regional prices

In **Market → US regional prices**, search for a part or kit and optionally select a sample date and one of twelve ZIP markets. The range on a title covers only the filtered dates and ZIPs. Expand it to see each dated asking price and the ZIPs that reported it. For example, search for `FF4D532G6000HC30DC01`. Its 32 GB DDR5 kit title has a $489.99 ask in Clayton, Missouri (63105) on July 16, 2026. This is the whole package amount. Shipping and tax are unknown.

The four fixed releases by the **CostInflation Team** are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). PC Scout retrieved them on January 1, 2027 and checked the license and exact CSV on each pinned revision. No merchant pages were requested. Each publication describes a prepared, quality-filtered research sample. It supplies no stable product ID, listing ID, seller, quantity available, exact capture time or transaction evidence. A common title can cover multiple variants. There is no guarantee a brand spelling is authentic. These data never feed live inventory, product links, sales, freshness, alerts or provider verification.

| Pinned source | Dates, 2026 | Original rows |
|---|---|---:|
| [DDR5 memory](https://huggingface.co/datasets/costinflation/ddr5-ram-prices-raw-dataset-2026/tree/3381bd2393d7f7dab3a9b13c22a968d320c51004) | Jul 13 – Aug 10 | 19,705 |
| [NVMe SSD](https://huggingface.co/datasets/costinflation/nvme-ssd-prices-raw-dataset-2026/tree/30050ecf5af992bde82876421f67fe4925145449) | Jul 13 – Aug 10 | 108,196 |
| [Internal HDD](https://huggingface.co/datasets/costinflation/internal-hdd-prices-raw-dataset-2026/tree/2713aff18a829f84176a82135a0d436c62af4155) | Jul 13 – Aug 10 | 12,765 |
| [Combined NVMe + HDD](https://huggingface.co/datasets/costinflation/122k-prices-ssd-vs-hdd-2026/tree/410c90716cb200525ff468b0f2ad00204f4cbd39) | Jul 21 – Aug 18 | 121,987 |

## Reconciliation

Of 262,653 input rows, **87,779** repeat the same category, literal title, reported package capacity and unit, date, ZIP and exact USD amount across two publications. The archive preserves both sources on a single observation. No rows were rejected. Combining equal observations across ZIPs yields the dated prices below. They describe listed prices, without implying independent sellers. No estimate of national market coverage is supported.

| Category | Literal titles | Dated prices | ZIP observations | ZIP observations without capacity |
|---|---:|---:|---:|---:|
| DDR5 | 226 | 2,772 | 19,705 | 1 |
| NVMe SSD | 1,053 | 18,971 | 138,802 | 5,381 |
| Internal HDD | 171 | 2,735 | 16,367 | 127 |
| Total | 1,450 | 24,478 | 174,874 | 5,509 |

Prices for different packages are never normalized into a single-device ask. Capacity describes the entire package and stays absent if unresolved, even if a title suggests a size. A multipack or memory kit can include several devices. Different prices on the same date remain distinct. All expected market-days were present per source. Missing titles on specific days provide no evidence of stock.

## Reproduce the bundle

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
