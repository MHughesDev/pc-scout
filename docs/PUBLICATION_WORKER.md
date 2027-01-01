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
| `weekly` | [Pricify](MARKET.md) product-level daily lows | Up to three due weeks in a pass. One-hour catch-up when behind. |

For a single check of eligible publications, run

```sh
pnpm --silent acquire --run=catalog,storage,weekly
```

For continuous checks on a running machine, run

```sh
pnpm --silent acquire --watch=catalog,storage,weekly
```

Only the explicitly named publications can be contacted. The two execution flags authorize these checks independently of the server's live mode and auto flags. An unknown name, repeated name or extra argument exits with code 2. No wildcard enables future sources. Use one watch process, or schedule the one-pass command hourly with the repository root as its working directory. Restart it on boot with the same private directory. No service or OS task is installed. Use Ctrl+C or SIGTERM to stop. Interrupted checks retain their reservations. A new process reopens the same schedules. Back up the full market folder separately from the inventory database.

## Interpret a pass

Each pass emits one JSON object. Times are Unix milliseconds in UTC. The five-minute deadline bounds cancellation of network work. A watch wakes between one minute and one hour later, based on the next due source. Publisher refusal does not select another feed as a substitute. Other selected sources continue independently.

- `local` reads existing coverage. `deferred` means this process did not obtain a due reservation. Inspect the persisted state for a prior failure or cooldown.
- `checked` and `cached` describe publication retrieval. Neither confirms retail inventory. A validated unchanged file adds zero prices. An interrupted or failed check leaves earlier files available. A damaged archive can produce a failure without a count.
- `observations` counts price cells visible in the current bounded view, including bundled data. `ignored` and `omitted` record unreadable files and window limits. `added` counts accepted daily additions by this pass. For weekly corrections, `installedWeeks` counts installed releases. Summing across streams can double-count offers.
- A one-pass failure or interruption exits with code 1. Watch mode continues after an individual failure. Schedule timestamps indicate publication verification only. The offer ledger, paid transactions and stock have independent evidence.
