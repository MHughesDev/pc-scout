# HDD capacity price index

Open **Market → HDD price index**. Compare 11 nominal capacities on one date, or choose a capacity to page through daily history. Expand a low to see the reported title, underlying list price, the listing's last update in UTC and links to the original daily CSV, JSON and published curve.

[HDDHunt](https://hddhunt.com/) publishes the [HDD Price Index](https://hddhunt.com/cheapest-hdd-per-tb/) for new internal 3.5-inch SATA HDDs on Amazon.com in the United States. The [January 1, 2027 edition](https://github.com/AdamDudley/hddhunt-price-index/tree/f89e6084509c331649d60b3e8b39931e934fcda6) is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep attribution, license link and modification notices when redistributing [the adapted data](../apps/server/src/market/hddhunt/LICENSE.md). PC Scout converts prices to integer US cents, deduplicates title strings and adds comparison rules. It makes no network request to Amazon, the publisher's listing API or the current price page.

## Coverage and exclusions

| Measure | Bundled publication |
|---|---:|
| First and last snapshot | 2026-08-17 through 2027-01-01 |
| Observed calendar days | 120 |
| Missing days inside that span | 18 |
| Capacity tiers, 4 through 24 TB by twos | 11 |
| Date and tier pairs with a low | 1,320 |
| Pairs with a median and sample size | 1,287 |
| Distinct reported titles | 88 |
| Distinct title, list price and listing update tuples | 1,317 |
| Comparable low changes / withheld | 1,076 / 244 |
| Comparable median changes / withheld | 1,210 / 110 |

The latest CSV is byte-identical to the final dated CSV, so it adds no observations. Each low is a published tier statistic in USD per nominal TB. One listing can recur and the lowest-priced model can change. Listing depth counts the publisher's reported tier population. Median sample size reflects the narrower data used for that statistic. Medians began on August 20 and require at least three samples. The source excludes used, external and SAS drives by its stated methodology. Individual SKU, seller, stock, condition, fees and shipping remain unverified. The index contributes no offers, products, transactions or individual price observations to inventory or market valuations.

The bundled 1TB.us internal drive history shares 200 date and capacity pairs, 144 involving an Amazon seller label. None of those Amazon rows share the corresponding HDDHunt list price. Shipping bases and snapshot times can differ. This overlap measures comparable dimensions alone. No product or seller join is supported.

## Disagreements and change rules

The dated JSON and CSV agree on all 1,320 lows, including the publisher's own rounding. The archived JSONL reports three different values on August 17. Revision order cannot be determined from these files. PC Scout retains both values.

| Tier | Dated USD/TB | Curve USD/TB |
|---|---:|---:|
| 6 TB | 26.33 | 26.00 |
| 8 TB | 32.37 | 34.60 |
| 16 TB | 34.48 | 36.11 |

Each change requires the preceding calendar day and the same nominal capacity. The 18 missing dates are August 26, September 3, 12 and 23, October 18–24 and November 17–23, all in 2026. There is no interpolation. Changes use the entire release before pagination.

A low change is withheld if either endpoint is flagged. Flags overlap. There are 99 rows before the publisher's documented August 27 capacity-screening cutoff, three conflicting lows, 103 earlier-date listing refreshes, three repeated price/update tuples and two mixed-capacity titles. The November 13 and December 16 nominal 16 TB picks contain multiple sizes and end in 4 TB or 2 TB. PC Scout cannot determine the actual capacity. Median changes are evaluated independently. A low's timestamp never acts as a median verification time.

## Reproduce and query

`GET /api/market/hdd-index` defaults to the latest archived day. Use `date=2026-08-17` for the eleven reported tiers or `tier=16&offset=25` for 25 daily rows in reverse order. Missing dates return 404. Conflicting selectors and invalid tiers return 400. An invalid release returns 503. `price` is the list price in cents. `low`, optional `curve`, `median`, `lowChange` and `medianChange` are cents per nominal TB. A zero delta is measured. A null delta has a reason in `lowHold` or `medianHold`. Publication commit time, snapshot day and listing update remain independent. Local reads never advance them.

Use Python 3.11+, Git and a local checkout containing the pinned commit. From the repository root, compare the generated output with the reviewed file.

```sh
python3 -B scripts/hddhunt_index.py /absolute/path/hddhunt-price-index | cmp - apps/server/src/market/hddhunt/index-data.json
```

The builder reads only pinned Git objects. It checks the publisher license, dates, completeness, tier arithmetic, medians, sample sizes and aliases. Every date carries the SHA-256 of both original files. Each compact tuple holds capacity TB, list cents, low cents/TB, median cents/TB, median sample size, tier depth, label index, exact listing update and optional alternate curve cents/TB. The server pins the entire adapted publication by SHA-256. For a new edition review licenses, methodology, historical revisions, gaps, aliases and overlap before changing the source pin, expected discrepancies, digest and tests. Keep prior editions available in Git. No automatic refresh runs.

## Edition review

On January 1, 2027 the latest public Git edition was still the bundled commit. HDDHunt expressly publishes the machine-readable repository under CC BY 4.0. Review the repository license, citation, methodology and generator before taking another public Git snapshot. The refresh uses an existing local Git object store, with no site crawling, listing API calls or execution of publisher code. The publisher introduced medians in its second August 20 publication, capacity screening August 27 and retry handling November 13. Keep the live card, which can include refurbished drives, outside the series.

Pass `--revision FULL_COMMIT_SHA` to inspect another local edition. Two historical publications have explicit method pins. Other candidates must descend from the January 1 pin and match its license, citation, README and generator hashes. Unexpected changes require review. The builder checks dated CSV and JSON sets against the series, source size bounds, duplicate keys, publication times and tier alignment. Its output does not install a candidate. Run `python3 -B scripts/test_hddhunt_index.py` for offline guard tests.

## Same-day revision and curve summaries

The Git history includes one replacement of a dated snapshot. On August 20, 2026 all 11 tiers gained median reporting at 08:49:09 +01:00. Comparing the first publication at 05:22:39 +01:00 with that replacement found ten changed listing timestamps, four changed depth counts, one changed title and two changed lows.

| Nominal size | First USD/TB | Replacement USD/TB |
|---|---:|---:|
| 18 TB | 27.72 | 30.50 |
| 22 TB | 31.77 | 31.61 |

The first three days (33 tier-days) were unchanged. The replacement matches the January archive, so the 11 earlier versions are retained only as `items[].superseded` on that date. They add ten distinct title, price and listing update tuples (1,317 → 1,327 across versions) and one previously unseen title (88 → 89). The other tuple repeats the replacement exactly. No previous pick enters daily comparisons or inventory. The superseded publication contained no medians. `coverage.revision` identifies each publication, with SHA-256 for its curve, CSV and JSON.

A single-day response includes `curveSummary` from the publisher's JSONL. Its 120 daily rows preserve both extremes (`minTb`, `min`, `maxTb`, `max`) and 117 reported `median16Plus` values. Amounts use cents per nominal TB. The last value is the median of the five 16–24 TB tier medians, with no weighting by listing count. On August 17 the maximum reflects the divergent curve. These statistics add no independent price samples.

Reproduce with the complete local history, including both August publications.

```sh
python3 -B scripts/hddhunt_index.py /absolute/path/hddhunt-price-index --revisions | cmp - apps/server/src/market/hddhunt/revisions.json
```

## Compare editions

Use `--compare OLD_SHA NEW_SHA` with full Git identifiers to report retained, unchanged, added, revised and withdrawn tier-days. The comparison resolves edition-local title references first. It distinguishes a recovered gap inside the old edition from an extension of its date range. Conflicts carry the date, capacity, dated low and curve low. No file or database is changed.

Against the prior January 1 pin, all 1,320 cells reproduce byte for byte. There are zero additional tier-days, recovered dates, withdrawals or rejected cells. The latest CSV repeats 11 cells. All three curve conflicts remain visible. The effective cutoff stays January 1, 2027. Missing dates never receive a value. The service reports `coverage.cutoff`, `withheldLow` and `withheldMedian` before slicing a response.

`coverage.overlap` compares only against the bundled US storage release named by its digest and cutoff. It counts distinct shared date and nominal capacity pairs, the subset with an Amazon label and the number of those Amazon rows with equal list prices. A damaged reference returns null instead of a false zero. Neither August edition overlaps the storage publication, which begins in December.
