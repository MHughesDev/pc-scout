# Component specifications

Open **Specifications → Components & standards**. Search by name, slug, maker or field value. The initial view shows CPU records with at least one populated field. Choose a group to compare source-wide field population. Choose **No fields** to inspect identity records. Only local, versioned reference files are queried.

For additional reported CPU, memory and battery configurations, search the [Linux and BSD hardware summaries](DMI.md). Those community reports have separate units and coverage.

## Provenance and use

- [Data from TechAPI](https://github.com/GetTechAPI/TechAPI), [release data-2026.12.20](https://github.com/GetTechAPI/TechAPI/tree/f0e2f7b929b072947b2dbc60798a2178ab6bba63/data) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The [adapted TechAPI records](../apps/server/src/components/data/techapi/LICENSE.md), including API extracts, retain this license. Share adaptations alike with attribution, the license link and a record of changes. The verified flag belongs to TechAPI. Each record includes its publisher-supplied citations, which can be shared, secondary or general sources.
- [TechFuelHQ PC Builder Parts Dataset (CC BY 4.0)](https://techfuelhq.com/tools/pc-builder/), copyright © 2026 [TechFuel HQ](https://techfuelhq.com/). [Version 2.1.1](https://github.com/iBlessi/pc-builder-parts/tree/bf3a2c62b9fd1354c6e4425d35ad0d327d9f6304) and the [adapted TechFuel HQ records](../apps/server/src/components/data/techfuel/LICENSE.md) are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Retain attribution and license and indicate changes. Publisher check dates are retained. 29 records lack individual citations.
- Each directory contains its own license and manifest. Source, group and upstream ID together form a key. Keep the two datasets distinct when reusing search results. The publisher's repository commit time is separate from model release precision, individual publisher checks and live collection. No local read constitutes verification. No price, score, rating, artwork, editorial recommendation or automatic compatibility decision enters PC Scout through this channel.

## Measured population

There were zero imported fields from either publication before PC-51. The dated snapshots add 18,552 records with 128,348 populated cells in 141 source-group columns. 16,254 records have at least one structured field. An array or object such as socket aliases or USB ports counts once. Zero and false are values. Identity, dates, variant metadata, citations and publisher flags are excluded. Of 18,523 records with citations, some only identify a model. TechAPI flags 10,856 records as verified. PC Scout did not independently verify these specifications.

| Publication and group | Records | With fields | Cells | Cited | Example field, before → after |
|---|---:|---:|---:|---:|---|
| TechAPI CPU | 6,437 | 6,414 | 56,658 | 6,437 | socket_slug 0 → 3,652 |
| TechAPI GPU | 2,864 | 2,859 | 29,890 | 2,864 | memory_gb 0 → 2,486 |
| TechAPI chipset | 726 | 726 | 2,718 | 726 | sockets 0 → 335 |
| TechAPI socket | 86 | 86 | 193 | 86 | pin_count 0 → 86 |
| TechAPI standard | 141 | 141 | 696 | 141 | specs.data_rate_mt_s 0 → 27 |
| TechAPI SoC | 1,449 | 1,412 | 6,118 | 1,449 | process_nm 0 → 1,293 |
| TechAPI laptop | 6,514 | 4,302 | 31,037 | 6,514 | ram_gb 0 → 2,466 |
| TechAPI monitor | 209 | 188 | 340 | 209 | panel_type 0 → 156 |
| TechFuel HQ CPU | 30 | 30 | 210 | 24 | cores 0 → 30 |
| TechFuel HQ GPU | 25 | 25 | 100 | 19 | length_mm 0 → 25 |
| TechFuel HQ motherboard | 16 | 16 | 128 | 11 | socket 0 → 16 |
| TechFuel HQ RAM | 13 | 13 | 65 | 11 | kit 0 → 13 |
| TechFuel HQ storage | 15 | 15 | 75 | 12 | interface 0 → 15 |
| TechFuel HQ PSU | 12 | 12 | 60 | 9 | wattage_w 0 → 12 |
| TechFuel HQ case | 15 | 15 | 60 | 11 | max_gpu_length_mm 0 → 15 |

The matrix reports all 31 part categories, eight with references. Whole laptops, SoCs, standards, chipsets and sockets remain outside part counts. The 6,514 laptop records include 5,775 distinct publisher base-model IDs. No counts are added to live providers, canonical products, listings, observations or benchmark submissions.

Each field's denominator is every record in that publication group, including identity-only records. Across the observed columns there are 276,528 possible cells, many conditional. Filtered results never shrink the denominator. 41,967 observations have directly comparable PC Scout hardware field labels. Unmapped source evidence remains visible at its original granularity. Missing fields can be inapplicable or unavailable. This measures source population only.

### Compatibility gaps

- TechAPI reports 5,503 CPU socket strings, with 3,652 explicit socket links. Seven truncated, tab-prefixed socket strings were removed. Socket references must resolve within the release. An unlinked package, multi-socket string or partial chipset list cannot establish fit. Board BIOS version and revision are absent in all 16 TechFuel HQ board records.
- Search both sources for Core i9 14900K. TechAPI reports 125 W TDP and 253 W maximum power. TechFuel HQ uses 253 W in its power field. Its Intel K series uses maximum turbo power while other records can use base power. Keep both publisher labels and avoid deriving a PSU recommendation. GPU chip specifications can differ from card-specific dimensions, bus interfaces can be pre-PCIe and data rates must be interpreted using the source's units.
- RAM capacity describes a whole kit. Check module count, board firmware and memory profiles separately. A RAM rating cannot verify stock CPU memory speed. Dated, planned or disputed records cannot establish availability.
- The 231 TechAPI monitor records explicitly tagged with an Amazon-derived dataset were withheld pending upstream provenance review. Reassess the rights to reuse the underlying observations before expanding this subset.

## Local API

`GET /api/component-specifications` accepts optional `source` (techapi or techfuel), `group` (from the release's groups), `q` (all terms, at most 100 characters), `evidence` (populated, verified, cited or empty) and `offset`. Up to 15 rows per page in pinned publication order. Each response carries source credits and terms, the category matrix and coverage for every group. A damaged or incomplete release fails closed with HTTP 503. No outbound requests run during search.

## Reproduce

Use Node 22.13 or later with dependencies installed. Run from the repository root. The public repositories permit direct dataset downloads. No secondary citation is fetched. Review license and schema changes before updating pins, record counts and data. Keep both release directories and their notices distinct.

```sh
staging=$(mktemp -d)
git clone --depth=1 --filter=blob:none --sparse --branch data-2026.12.20 https://github.com/GetTechAPI/TechAPI.git "$staging/api"
git -C "$staging/api" sparse-checkout set data/cpu data/gpu data/chipset data/socket data/standard data/soc data/laptop data/monitor
git clone https://github.com/iBlessi/pc-builder-parts.git "$staging/fuel"
cd apps/server
node --import tsx src/components/pack.ts "$staging/api" "$staging/fuel" "$staging/out"
diff -rq --exclude=LICENSE.md --exclude=.gitattributes src/components/data "$staging/out"
```

The builder reads pinned Git blobs, projects technical columns, flattens nested keys and preserves variants. Partial release dates retain their published precision. Empty, unknown and N/A values are omitted. Output is UTF-8 JSON Lines with SHA-256 and record counts per file. The loader rechecks hashes, size bounds, source and group scoping, duplicate identities, dates, citation protocols, field values and socket references. Review changes in a fresh directory, preserve the license files and run `pnpm verify` before publishing. Restart the local server after updating the files.

See [Storage model evidence](STORAGE_MODELS.md) for the separate Linux Hardware drive lookup, report reconciliation and exclusions.
