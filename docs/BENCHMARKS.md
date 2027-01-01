# Benchmarks and performance per cost

The **Benchmarks** tab offers two separate views.

- **Blender Open Data** searches 2,000 linked public submissions by reported device, Blender version, OS or compute backend. The app loads the sample when this tab opens and shows 40 rows at a time. Select a device name to inspect its public submission. The score sums [Cycles samples per minute](https://opendata.blender.org/about/#benchmark-score) across Monster, Junkshop and Classroom, rounded to two decimals. Hardware configuration, software and submission conditions can vary even for the same label. Product SKUs remain unconfirmed, so these observations stay outside the cost rankings.
- **Performance per cost** compares licensed tests you explicitly associate with local products. No generated scores or fallback exchange rates enter this view. It is empty until there are imported tests and comparable prices.

## Public sample and provenance

On January 1, 2027 the [Blender Open Data download](https://opendata.blender.org/download/) published a [CC0](https://creativecommons.org/publicdomain/zero/1.0/) daily ZIP. The archive contained 443,067 records. Of those, 202,203 met the selection rules below. PC Scout selected 2,000 submissions made between November 26, 2023 and December 31, 2026 UTC. All 90 previously linked submissions retained their IDs, devices, platforms, versions, scores and UTC minutes. The [sample](../apps/web/src/data/blender-sample.json) includes 11 Blender versions and 1,235 distinct device labels. A reported label may have aliases.

| Compute backend | Submissions |
| --- | ---: |
| CPU | 1,455 |
| GPU (OptiX) | 348 |
| GPU (HIP) | 120 |
| GPU (CUDA) | 42 |
| GPU (oneAPI) | 26 |
| GPU (Metal) | 9 |

The sample spans 944 CPU labels, 291 GPU labels, 1,102 Windows runs, 803 Linux runs and 95 macOS runs. These counts describe a curated sample. Do not infer market share, average performance, price, availability or product compatibility from this selection.

### Selection

1. Use version 4 submission records from 2023 onward, submitted before the UTC snapshot date. Require all three named scenes exactly once, with positive finite measurements, one consistent compute device and backend, the same OS and Blender 4.x or 5.x version. CPU tests require one reported socket. Keep only recognized device families, OS labels and backends. Remove trademark markers, clock suffixes and the LTS display suffix for search. Duplicate eligible submission IDs stop the import.
2. Preserve the [90 earlier IDs](../scripts/blender-baseline.txt) only when they still qualify. If an ID is missing or no longer qualifies, stop for review. For remaining runs group by device label, backend and OS. Take the latest run per Blender version and keep up to three of the most recent versions in each group.
3. Fill the sample with the newest of each group first, then second and third choices if needed. Order each round by descending submission time with ID as a deterministic tie-breaker. Scores have no effect on selection. Keep only the public ID, device label, version, OS, backend, UTC minute and rounded score. Never copy raw machine payloads or account information into the application.

### Reproduction

The optional [extractor](../scripts/blender_sample.py) uses Python 3.11 or newer and the standard library. Download the [official ZIP](https://opendata.blender.org/snapshots/opendata-latest.zip) separately and keep it outside the repository. This URL rotates daily. For the exact check use the January 1 ZIP containing `opendata-2027-01-01-000000+0000.jsonl`. It was 104,258,844 bytes with SHA-256 `f5766e9d30b2cdbb8b2f6ac552cde909a330785b2f41f79f1f3045f233d3aad0`. Keep the archive locally if exact reproduction will be needed later.

```sh
python3 -B scripts/test_blender_sample.py
python3 scripts/blender_sample.py --check /path/to/blender-20270101.zip
python3 scripts/blender_sample.py --check-later /path/to/opendata-latest.zip
```

The first check exercises synthetic records offline. The second regenerates the complete sample and compares it with the committed file. For a later daily ZIP, the third command reapplies the original date cutoff and checks every selected row. A later ZIP may have revisions or removals. This check cannot establish the original ZIP digest. All three commands leave the committed sample untouched.

To prepare a reviewed update, run `python3 scripts/blender_sample.py --write /path/to/newer.zip`. The tool streams the JSONL without unpacking it to disk, verifies the embedded license digest, bounds input to 128 MiB compressed and 2,400 MiB for the JSONL, and limits the final sample to 340,000 bytes. It rejects older or conflicting same-day snapshots. Review the new edition and its coverage, update this document and the pinned values in [the web test](../apps/web/test/benchmarks.test.ts), rerun the exact check, then run `pnpm verify`. The application and CI do not fetch the ZIP.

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
