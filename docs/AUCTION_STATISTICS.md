# Monthly US auction statistics

Open **Inventory → US surplus price statistics**. Choose a hardware group to see reported lot counts, medians and averages by month. Choose **Electronics by state** for the publisher’s broader category with state, month and 25th, 50th and 75th percentiles. The current capture month is marked partial. A blank result means no published statistic under these filters. Do not substitute zero.

[BidProwl Research](https://bidprowl.com/research) publishes these two aggregate datasets under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). PC Scout selects and reformats part of the CSV data, preserves cents and sample counts and displays prices in USD. Keep this attribution and the in-app credit when redistributing. The [separate live lookup](BIDPROWL.md) has its own usage limits and cannot populate these statistics.

## January 1, 2027 capture

| Published CSV | Input rows | Kept | Out of scope |
|---|---:|---:|---:|
| [US government surplus price index](https://bidprowl.com/research/datasets/price-index.csv) | 2,018 | 154 | 1,864 |
| [Tracked items](https://bidprowl.com/research/datasets/sold-items.csv) | 345 | 24 | 321 |

- The index includes 150 electronics cells with a named state or district and four with no state code, October 2026 through January 2027. **Region unspecified** is not a national summary.
- Eight publisher labels have three months each, October through December 2026. These cover Chromebooks, Cisco equipment, computer monitors, computer servers, Dell Latitude, Dell OptiPlex, HP laptops and MacBooks.
- The two tables can overlap each other, the [GSA history](PUBLIC_AUCTIONS.md) and items within a group. Counts describe the publisher’s sample for one cell. Never sum them into coverage, use average prices as median values or derive a state-level model price from the two tables.
- A lot can represent a single machine, a pallet, mixed goods or accessories. Electronics includes non-computer equipment. No underlying records, quantities, fees, condition or settlement proofs are available in these tables. Population coverage and representativeness are unknown. The 178 cells contribute no individual transactions, listings, products, prices or verified-stock evidence.

## Reproduce and update

This is an offline reviewed snapshot. On January 1 the [robots policy](https://bidprowl.com/robots.txt) allowed the two research downloads and both responses supplied the expected CSV names and CC BY 4.0 license headers. Review those permissions again before retrieving another edition. The CSV URLs rotate. HTTP response time, download day, sale month and publication time can differ. The exact publication time was unavailable. To reproduce the included edition use the original pair of files matching the SHA-256 values in the [snapshot](../apps/web/src/data/bidprowl-statistics.json).

Save the CSV bytes and response headers as `price-index.csv`, `price-index.headers`, `sold-items.csv` and `sold-items.headers` outside the repository. Keep headers private. The following example makes two requests to the published files with no redirects. Only use it when reuse and download remain permitted.

```sh
mkdir -p /private/path/research
for file in price-index sold-items; do
  curl --fail --max-time 30 --max-filesize 1000000 \
    --dump-header "/private/path/research/$file.headers" \
    --output "/private/path/research/$file.csv" \
    "https://bidprowl.com/research/datasets/$file.csv" || exit 1
done
```

Use the actual UTC download day for the pair. The January 1 reproduction command is

```sh
node scripts/auction-statistics.mjs --check /private/path/research 2027-01-01
```

For a later capture use `--preview` with its date and redirect to a new file outside the repository. The script never replaces a snapshot. It checks both response licenses, names, schema, month, state codes, integer counts and cents, percentile ordering and duplicate keys. It does not infer that an incomplete download ending on a whole row is a complete edition. Check original file lengths, changed cells and disappeared months manually before promoting a new snapshot by PR. Keep older snapshots in Git. Update the pinned tests and counts, run `--check` and run `pnpm verify`.
