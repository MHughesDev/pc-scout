# Collect dated US hardware prices without a web server

PC Scout can check licensed publications from a private, persistent machine. The command requires the [normal installation](../README.md#quick-start). It takes no provider credentials and never opens an HTTP listener, checks merchant pages, activates a saved search or writes to Inventory.

## Check coverage offline

```sh
pnpm --silent acquire
```

This reads the bundles, downloaded files and existing schedules. It does not create an archive or make requests. Use `--status=weekly` to inspect a single source. The archive defaults to the current account's `~/.pc-scout/market`. Set `PC_SCOUT_MARKET_DIR` to a private absolute local directory to use another location. Use the same directory and account for CLI commands and the app. A temporary checkout or a fresh container alone cannot accumulate history.

## Choose the publications

| Name | Evidence retained | Timing |
| --- | --- | --- |
| `catalog` | [TechFuelHQ daily retail catalog](DAILY_CATALOG.md) with seller item codes | From 13:00 UTC. A missed edition may be overwritten. |
| `storage` | [1TB.us storage and RAM](STORAGE_HISTORY.md) daily asks, listed shipping included | From 13:00 UTC. The published history can backfill intact dates. |
| `identifiers` | [1TB.us seller keys](STORAGE_HISTORY.md) matched to today's dated prices | Checks after storage. A missing CSV day defers the JSON request. No new price observation. |
| `histories` | [TechFuelHQ model histories](PRICE_HISTORIES.md) for seven hardware categories | From 13:00 UTC. One compatible edition per day. No direct seller lookup. |
| `weekly` | [Pricify](MARKET.md) product-level daily lows | Up to three due weeks in a pass. One-hour catch-up when behind. |

For a single check of eligible publications, run

```sh
pnpm --silent acquire --run=catalog,storage,identifiers,histories,weekly
```

For continuous checks on a running machine, run

```sh
pnpm --silent acquire --watch=catalog,storage,identifiers,histories,weekly
```

Only the explicitly named publications can be contacted. The two execution flags authorize these checks independently of the server's live mode and auto flags. An unknown name, repeated name or extra argument exits with code 2. No wildcard enables future sources. Use one watch process, or schedule the one-pass command hourly with the repository root as its working directory. Restart it on boot with the same private directory. No service or OS task is installed. Use Ctrl+C or SIGTERM to stop. Interrupted checks retain their reservations. A new process reopens the same schedules. Back up the full market folder separately from the inventory database.

The two TechFuelHQ publications share publisher pauses and leases. The two 1TB.us publications have the same protection. A retry delay on one prevents requests to its sibling until it expires. The worker checks catalog and storage before auxiliary releases. To run fewer channels, list only their names. For example, `--run=storage,identifiers` updates only US storage, RAM and the associated retailer IDs. If storage is not selected, the identifier check still needs today's local CSV.

## Interpret a pass

Each pass emits one JSON object. Times are Unix milliseconds in UTC. The eight-minute deadline bounds cancellation of network work. A watch wakes between one minute and one hour later, based on the next due source. Publisher refusal does not select another feed as a substitute. Other selected sources continue independently.

- `requests` counts requests attempted by this process including policy and metadata. `responses2xx` counts successful transport responses. A 200 can still be a refusal, an invalid file or a replay.
- `local` reads existing coverage. `deferred` means this process did not obtain a due reservation. Inspect the persisted state for a prior failure or cooldown.
- `checked` and `cached` describe publication retrieval. Neither confirms retail inventory. A validated unchanged file adds zero prices. An interrupted or failed check leaves earlier files available. A damaged archive can produce a failure without a count.
- `observations` counts price cells visible in the current bounded view, including bundled data. `ignored` and `omitted` record unreadable files and window limits. `added` counts additions by this pass in that row's units. Identifier additions count price rows newly enriched with a seller key, not separate prices. For weekly corrections, `installedWeeks` counts installed releases. Summing across streams can double-count offers.
- A one-pass failure or interruption exits with code 1. Watch mode continues after an individual failure. Schedule timestamps indicate publication verification only. The offer ledger, paid transactions and stock have independent evidence.

## Reconciliation on January 1, 2027

The read-only check measured 209 catalog asks, 6,483 storage and RAM asks, 241 rows with seller identifiers on the latest storage day, 2,005 priced model group-days and 68,376 Pricify daily lows. The separate 3,202 prior closes and 24,478 collapsed regional points are outside these workers. The [model price report](PRICE_HISTORIES.md) identifies 15 potential overlaps across the two TechFuelHQ channels. Three missing model dates (December 5, 7 and 21) remain absent. Other intersections are unknown. The price series do not share a universal item identifier.

The seven new CSV downloads matched their published hashes. An isolated offline replay of the 15 policy, publication and file responses through the headless collector supplied explicit cache signals. It kept the 2,005 validated observations, added zero, and left verification unknown. The next run on the same directory made zero requests. This rehearsal verifies replay handling. A future edition and a continuously running private host are required to measure daily growth.

The [optional offline archive](ARCHIVE.md) includes model history JSON and attribution plus validated download paths. It excludes scheduler databases. Preserve the market folder separately during migration to carry forward outstanding rate limits and reservations.
