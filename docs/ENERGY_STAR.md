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

## Check all seven public APIs in one pass

PC-173 adds a [collector](../apps/server/src/energy/collect.ts) independent of the price worker. From `apps/server`, the first command prints the bundled edition with zero requests. Use the second only after reviewing the current EPA license, access policy and applicable limits. Use one trusted, private absolute path outside the checkout for all attempts by this installation. Existing POSIX directories must belong to the operator and have mode 0700.

```sh
node --import tsx src/energy/collect.ts
node --import tsx src/energy/collect.ts --run /srv/scout/energy
```

The collector reserves one attempt per UTC day in that directory. An interrupted run consumes its slot. Honor publisher delays, keep the SQLite state with the archive and never switch directories to force a retry. When using the shared [request budget](REQUEST_BUDGET.md), include the publication channel for provider `energy-star` at `data.energystar.gov`. No credentials, browser, seller calls or background worker are required.

- One policy read checks the exact metadata, [count](https://dev.socrata.com/docs/functions/count) and data URLs for all tables. Reads run serially with at least one second between responses and the next request. A longer declared delay is observed up to eight seconds, with longer delays stopping the pass. The pass permits 22 requests in four minutes and 30 seconds per request. Refusal, redirect, throttling or failed validation stops collection. A publisher retry delay persists across restarts.
- The official license and schema, response freshness and decoded size limits apply before staging. Each count and data pair must have the same Last-Modified time, no stale flag and the same number of rows. Empty tables, 10,000 or more rows, duplicate certification IDs, older editions and changed data under an unchanged revision fail the pass. A failure exits 1. A deferred attempt returns `deferred` without requests.
- A successful first pass stages all seven compressed files under a private directory named by the SHA-256 of its manifest. Later unchanged editions reuse that directory. The report compares the reopened tables to the preceding local edition or, initially, the bundled edition. Review per-table additions, changed rows, removals, absent cells and schema changes. Conditional fields can be absent by design. The collector retains previous editions and leaves the selected edition alone.
- To view a reviewed edition, set `PC_SCOUT_ENERGY_EDITION` on the server to its full absolute path, including the 64-character digest, and restart. Only use directories created by the trusted collector. The directory name pins the manifest and the manifest pins all seven tables. Errors return 503. To roll back, select the previous digest or unset the variable for the bundled release, then restart. This selection affects the Specifications reader only.

### January 2, 2027 UTC check

The collector received 22 HTTP 200 responses totaling 18,986,642 decoded bytes, including policy, seven metadata documents, seven counts and seven complete tables. An earlier separate policy check also succeeded. No paid access or credentials were used. The publication timestamps remained January 1 UTC for every table. The per-table counts above matched exactly, with zero added, changed, removed or rejected IDs and zero schema changes. The result retained 9,262 certification IDs and 384,723 populated cells with 187,693 absent cells. Reading the edition again offline yielded zero additions.

The reopened Specifications endpoint reported 9,262 rows, 9,107 with the United States listed and 394 matching Ryzen. Restarting the reader with the bundled edition reproduced those counts. This is a one-time check of a single publisher. It adds no live offers. Run the intercepted API, replay, failure and rollback tests from `apps/server`.

```sh
node --import tsx --test test/energy-api.test.ts test/energy.test.ts test/display-routes.test.ts
```

## Reproduce or prepare a new release

By default the server reads committed Brotli snapshots locally. Each file contains the original row objects, selected schema metadata, original data and metadata SHA-256 digests, source URL and license. The manifest pins compressed bytes and row counts. Use Node 22.13+ from the repository root to verify these files without network access.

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
