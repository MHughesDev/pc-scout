# EPA specification references

Seven January 1, 2027 [ENERGY STAR open data](https://data.energystar.gov/) releases from the U.S. Environmental Protection Agency. EPA [encourages developer use](https://www.energystar.gov/products/spec/energy_star_api_user_essentials_pd) and each dataset links the [EPA Standard Open Data License](https://edg.epa.gov/EPA_Data_License.html). EPA describes its data as public domain in the US by default and provides no warranty. No certification logo is used. PC Scout makes no claim of endorsement or of continuing certification.

| Official source metadata | Certification IDs | US in markets | Populated cells | Published columns |
|---|---:|---:|---:|---:|
| [Computers v9](https://data.energystar.gov/api/views/rxdj-2c88) | 1,870 | 1,863 | 89,903 | 68 |
| [Displays](https://data.energystar.gov/api/views/qbg3-d468) | 3,027 | 2,890 | 105,096 | 44 |
| [UPS](https://data.energystar.gov/api/views/ifxy-2uty) | 878 | 878 | 54,872 | 102 |
| [Enterprise servers](https://data.energystar.gov/api/views/qifb-fcj2) | 452 | 452 | 71,081 | 196 |
| [Large network equipment](https://data.energystar.gov/api/views/n8cx-m62r) | 96 | 96 | 3,531 | 223 |
| [Data center storage, block I/O](https://data.energystar.gov/api/views/3uec-2gqf) | 86 | 86 | 3,735 | 114 |
| [Imaging](https://data.energystar.gov/api/views/t2v6-g4nf) | 2,853 | 2,842 | 56,505 | 36 |

9,262 distinct IDs describe models, families or tested configurations. A row can cover multiple markets, variants or product codes. A reported market does not imply stock. Each field retains its publisher key, label with applicable units, source value, type and configuration qualifiers. SODA numbers remain decimal strings. Missing values stay absent. Minimum and maximum UPS configurations stay separate. Dates for certification and availability are publisher statements. Inventory, price, matching, compatibility and live provider counters never consume these rows.

The 384,723 populated cells include identifiers, reported values, metadata and any suspect codes. The denominator of 572,416 is the sum of each table's row count times its published columns. Many fields are conditional. Coverage measures source population only, without inferring applicability or market share.

## Reproduce or prepare a new release

The server reads committed Brotli snapshots locally. Each file contains the original row objects, selected schema metadata, original data and metadata SHA-256 digests, source URL and license. The manifest pins compressed bytes and row counts. Use Node 22.13+ from the repository root to verify these files without network access.

```sh
pnpm --filter @pc-scout/server exec node --import tsx --test test/energy.test.ts
```

The offline builder takes a **trusted** staging directory. Digests detect changes, they cannot authenticate origin. Before refreshing, recheck each source's publisher and license, [API guidance](https://data.energystar.gov/stories/s/Developers/me9a-5y43) and [robots policy](https://data.energystar.gov/robots.txt). Use only the listed public read paths, one request at a time, at least one second apart or longer when required. Stop on refusal, throttling, redirect, challenge or policy change. No account was necessary for the January JSON reads. The older rows.csv export returned HTTP 410. [SODA 3](https://dev.socrata.com/docs/verbs) requires authentication or an app token.

For each ID in the table, save the following files together. Preserve original file timestamps and server response headers. The public endpoints change over time. Repacking a new release need not reproduce January bytes.

- `ID.data` from `https://data.energystar.gov/api/views/ID` (up to 1 MB).
- `ID.json` from `https://data.energystar.gov/resource/ID.json?$limit=10000` (up to 7.5 MB), and `ID.json.head` containing that response's HTTP status and headers. Use single quotes in a shell. Save directly to staging so the file modification time records the collection finish. Keep only public data in the repository.

```sh
pnpm --filter @pc-scout/server exec node --import tsx src/energy/pack.ts /absolute/staging /absolute/new-directory
```

The builder checks license, schema, identity, limits and the response's out-of-date flag. It rejects an empty table or one hitting the row ceiling. It records Last-Modified, HTTP Date and the local collection time separately. None proves current availability. Metadata's cached column counts can lag the JSON data. Use actual rows. Review additions, removals, schema drift and chronology before replacing the bundle through a reviewed PR, updating tests and keeping older releases in Git. There is no background refresh or cache-derived verification.

## Find models and assess identifiers

Open **Specifications** to search for a brand, model, certification ID, processor or display type. Select a table for per-field counts and percentages. Expand a record to inspect source values, dates, scope and code warnings. Only public EPA metadata is linked. Inspect publisher-provided URLs as plain text.

`GET /api/specifications` returns up to 15 records in fixed dataset and certification ID order, with the full matching count. Supply `dataset` (one table ID), `q` (up to 120 characters, all terms required), `us=true` (United States explicitly listed), `gtin` (exact, check-digit validated) or `offset` (0–70,000). Each returned field key maps to a label, type and populated count through its dataset ID. With a selected dataset, its full coverage remains available even when the query has no hits. The server validates and indexes the seven compressed files once on first use, retaining the index until restart. A broken release returns 503.

The UPC column is populated in 3,792 records. Splitting only at semicolons and applying PC Scout's normal GTIN validation leaves 3,543 records with valid codes. There are 21,164 distinct valid codes, including 807 shared across records. 1,165 records contain multiple valid codes. The 389 rejected tokens remain in original source evidence only. An exact code search for `884116464679` returns three records. Restricting the search to one record still shows the conflict. These metrics describe syntax and collisions, without an independently labeled SKU accuracy claim.

For CPU, GPU, board and other component references, see [Component specifications](COMPONENT_SPECIFICATIONS.md).
