# Benchmarks and performance per cost

The **Benchmarks** tab offers two separate views.

- **Blender Open Data** lets you search a local snapshot of 90 linked public submissions for 17 CPU and GPU labels by version, device, OS or compute backend. The [publisher's data archive](https://opendata.blender.org/download/) identifies the dataset as CC0. Each row retains the submission URL, reported device, version, OS, backend, UTC time and score. These are selected individual observations, not population statistics. The exact scene set and catalog SKU are unconfirmed, so these reference scores never enter cost rankings. No user handles or raw machine payloads are stored.
- **Performance per cost** compares licensed tests you explicitly associate with local products. No generated scores or fallback exchange rates enter this view. It is empty until there are imported tests and comparable prices.

## Import checked measurements or estimates

Use an inventory with [catalog products](CATALOG.md). Inspect the product ID, identity keys, revision, pack size, variant and matched offers before importing. Verify the exact tested configuration independently and ensure you have permission to keep and display its results and attribution. A matching product code does not establish that the hardware was tested or that a license applies.

From the project root, with the same `PC_SCOUT_DB` as the server, inspect IDs and keys, then import a local JSON array.

```sh
pnpm --filter @pc-scout/server exec tsx src/inventory/catalog-cli.ts products
pnpm --filter @pc-scout/server exec tsx src/benchmarks/import-cli.ts /absolute/path/tests.json
```

This example shows the schema with entirely fictional test data. Replace every field with checked evidence before import.

```json
[
  {
    "productId": 1,
    "productKey": "gtin:00036000291452",
    "kind": "part",
    "verifiedVariant": true,
    "workload": "Example memory throughput",
    "version": "1.2",
    "profile": "Desktop • single worker • 64 MB buffer • Windows",
    "configuration": "32 GB DDR5 2x16 GB Rev 1.0, 4800 MT/s",
    "unit": "GB/s",
    "direction": "higher",
    "score": 40,
    "evidence": "measured",
    "samples": 3,
    "methodology": "Median of three runs after warmup",
    "testedMs": 1769903999000,
    "source": "https://lab.example.org/results/memory",
    "sampleId": "m1",
    "attribution": "Fictional test lab",
    "license": "LicenseRef-Synthetic",
    "licensed": true
  }
]
```

- Copy an exact identifier from the product's `identity.keys`. The importer checks the key and kind together against the selected product. `verifiedVariant` is an operator attestation. Use `pc` only for a whole-system test with known CPU, GPU, memory and storage. Never infer whole-system performance from individual parts.
- Use consistent workload names and include all controls in `profile`, such as scene set, OS, backend, resolution, settings and test method. Put the individual machine or part setup in `configuration`. Only equivalent protocols should share a profile. The service cannot infer omitted controls from free text.
- Use `measured` with a positive sample count or `estimated` with zero measured samples and a description of the estimation method. Use a positive score and `higher` for throughput or `lower` for elapsed time. Times are Unix milliseconds in UTC.
- Allowed license labels are `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0` or a documented local `LicenseRef-...`. Keep the actual license and permissions with your source records. `licensed` attests that the intended use is permitted. The loader performs no remote checks. Provide a public HTTPS result link without credentials, query or fragment, an opaque sample ID and attribution. Never include access tokens.
- The maximum import is 2 MB and 1,000 records. The entire file rolls back for malformed fields or a conflict under the same source URL and sample ID. Exact replays add nothing. Local tests reside in `benchmarks_v1` in the same SQLite file. [Backups](MAINTENANCE.md) include them, and retiring a product removes its associated tests. Removing just one seller leaves tests attached to an independently supported product.

## Compare prices

Choose workload, reporting currency, age window and price basis. Use a destination such as `US-MO` for delivered cost. The API supports `GET /api/benchmarks` and `GET /api/benchmarks/compare?workload=Example%20memory%20throughput&currency=USD&basis=item&destination=US&days=30`. Windows are 1, 7, 30, 90 or 365 days.

Each row links to the test and seller and identifies the exact dated observation, product, catalog decision, native price and conversion evidence. Price joins use the latest recorded fixed price per offer, an active catalog link, matching key, exact variant and consistent identity evidence. Missing, expired, unavailable, sold and unsuitable offers cannot resurrect earlier prices. These are historical observations. Verify availability with the seller.

**Item** uses the price before charges. **Delivered** requires a complete [destination quote](VALUATION.md) for a single listing with known shipping, tax, fees and duty. Currency conversion uses PC-14 arithmetic and a direct dated rate published at or before observation, at most 72 hours old. The API reports exclusions and withholds the entire result above 500 candidate test and offer pairs for the workload.

Rankings never mix measured tests and estimates, parts and systems, versions, profiles, units, score direction, market, category or condition. Higher-is-better scores are divided by price. For lower-is-better metrics the ratio is `1 / (score × price)`. Each compatible test and offer pair is shown separately. Repeatability confidence is a descriptive heuristic, low for one to four measured samples and moderate for five or more. An estimate never receives a measured grade. This is not a statistical confidence interval or an endorsement of a source.
