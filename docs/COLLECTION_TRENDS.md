# Reconcile retained collection growth

Data health → Collection shows 24 complete UTC hours or 30 or 365 complete UTC days. The read-only endpoint is `GET /api/collection/trends?range=24h` with alternatives `30d` and `365d`. A refresh reads a new local snapshot with its own measurement time. The live partial period stays in the rolling counts. UTC boundaries do not shift for local daylight saving.

- First receipt dates start with schema 11. Reanchoring preserves a surviving product's receipt. Retiring the last supported product removes its count. Older products and decisions missing an original receipt stay undated. Products discovered in imports count separately.
- Observed time uses the retained offer event. Saved time uses the local run commit marker. Search includes scheduled runs. File snapshots are separate. Older events without markers can populate only a legacy observation bucket. No sale, stock or source permission is inferred.
- No evidence on an axis produces a shaded gap. The table shows zero only in a period with evidence on that axis. An empty committed attempt is evidence of local activity even with zero observations. Missing periods do not prove a worker outage. The earliest recorded receipt and last explicit rebuild time can both be unknown.

## Migration, rebuild and recovery

Keep a checked backup before the first schema 11 open. The migration creates three tables and four triggers. New observations are grouped by run and UTC hour inside the transaction. One insertion-time aggregate and one per distinct event hour are updated per nonempty run. Removal adjusts only the affected hours. Foreign keys retire product receipts. Run replay cannot fire the insert trigger twice. Legacy snapshots with existing observations show an incomplete series until the rebuild finishes.

From apps/server, use `node --import tsx src/inventory/trends/cli.ts /absolute/path/to/inventory.sqlite --resume` against a previously backed-up inventory. This explicitly writes progress, can upgrade an older inventory, and never contacts a provider. Use the normal witness configuration for an enrolled file. Prefer a quiet period. Each commit scans up to 5,000 observations. Restart after an interruption with the same command. To repair the counters from retained rows use `--restart` once, then resume. New writes above the initial high ID remain counted. The rebuild never infers lost first receipt dates. A date or file marked unknown stays unknown until evidence exists.

On failure stop the writer, retain the affected copy for diagnosis and follow the backup and archive recovery instructions. Older binaries cannot read schema 11. Roll back with the matching verified backup and prior application together, respecting erasure and witness checks.

The synthetic regression starts with three search observations, one imported observation, replay and a rolled-back run. Reanchoring, one compaction, a new write during rebuild and deletion leave two search observations and one file observation, exactly matching a fresh rebuild. The tests include interrupted migrations from each supported version, restored v6 and v9 copies, explicit zero writes, missing periods and legacy rows. These results measure behavior on generated input only.
