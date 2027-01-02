# Offline shopper release checks

Run in a clean, installed checkout with Node 22.13 or later. Supply a local Chrome or Chromium executable via `PC_SCOUT_CHROME` if the default `google-chrome` command is unavailable.

```sh
pnpm build
cd apps/server
node --import tsx --test ../web/test/release-scenarios.test.ts
node --import tsx ../web/scripts/release-scenarios/run.mjs --screenshots
```

The test command exercises the real Fastify routes via injection. The browser command runs the built React bundle on loopback using a fresh Chrome profile and a private automation pipe. It checks 1280 and 390 CSS pixel widths. Omit `--screenshots` for a report only. With that flag the marked PNGs remain in a new temporary directory printed to stderr. Remove that directory after inspection. Tests and CLI remove all disposable inventories and profiles on normal completion or a failed check.

All offers are **synthetic**. Each scenario saves a paused filter in a new SQLite file. The saved source selection tests the saved-query validator only. Copy filters starts a manual search against a dedicated synthetic registry. The test process selects live code paths solely to exercise normalization and writes on that file. It replaces the provider transport before starting a search, rejects unexpected requests and never starts a scheduler. A documentation IP represents item links. The browser checks their destinations without visiting them. No installed inventory, provider credential, real stock or confirmed sale is required or measured.

| Journey | Expected final result | Retained before display filters |
| --- | --- | ---: |
| Desktop DDR5 | 2 groups, 3 source IDs, including a low ask with unknown shipping | 6 |
| Used or refurbished gaming PC | 1 manufacturer-refurbished PC with discrete graphics, 1 TB NVMe and 2 TB HDD | 4 |
| Damaged auction | 1 pickup-only lot of 3, with bid and premium shown separately | 2 |
| Closing during search | A preview appears, then the authoritative snapshot has 0 matches | 1 |

Compare the native prices and IDs with `cases.mjs`. The memory search excludes the single module, notebook kit and parts-only offer. A duplicate from the same source is stored once. A matching second source remains inspectable even after grouping. The PC search requires every selected GPU and drive property. An elapsed auction stays in history without sale evidence.

The command writes JSON to stdout and exits nonzero on discrepancies. Each run reports milliseconds from engine invocation to first matched batch and final snapshot via a monotonic clock. Rendered time measures browser submission to completion observed in the DOM. Closing includes the deliberate preview barrier. These durations measure a local simulation. The frozen observation clock begins at 2027-01-01 12:00 UTC. At 15 minutes the ledger and refreshed browser show stale fixed offers and ended bids. Every comparison lacks at least one delivered charge, so there is no delivered-price winner. Manual searches must leave the alert inbox empty.

The report compares the expected provider-scoped IDs against the engine, actual SSE frames, expanded cards and reopened ledger. Retention uses the complete normalized population, including filtered and expired rows. The four scenarios use separate databases. Do not add them to operator coverage. To roll back the feature, revert the milestone merge and rebuild the bundle. No operator schema or configuration changed.
