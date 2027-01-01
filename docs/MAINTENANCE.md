# Offline inventory maintenance

The inventory defaults to indefinite retention on the local server. Cleanup is manual. There is no deletion endpoint, timer or automatic purge. The commands below work on the file selected by `PC_SCOUT_DB` or the server account's default inventory. Run from the repository root on a trusted machine with Node 22.13+ and dependencies installed.

Stop the server and any other writers first. Check the selected database and the system clock. Use absolute paths to a private local directory on a filesystem that supports hard links. The examples use POSIX paths. On Windows, supply full Windows paths. Quote paths containing spaces.

## Backup and restore

```bash
pnpm --filter @pc-scout/server exec tsx src/inventory/maintenance-cli.ts backup /private/scout-backup.sqlite
pnpm --filter @pc-scout/server exec tsx src/inventory/maintenance-cli.ts restore /private/scout-backup.sqlite /private/recovered.sqlite
```

Backup uses SQLite to capture committed changes, including frames still in the write-ahead log. The command validates the database, foreign keys, schema version and table counts before publishing a standalone copy. Counts include the installed benchmark and valuation tables, including charges, settlement proofs, references, rates and publication state. A standalone restore leaves absent extensions uninstalled. Leave enough space for the copy and SQLite's temporary work. The parent directory must exist. Existing targets and names with existing SQLite sidecars are refused.

Restore accepts only a trusted standalone snapshot and creates a new database. Keep the original and the backup unchanged. Point a separate server in demo mode at the recovered path with `PC_SCOUT_DB`. Compare the collection summary, an offer timeline, product decisions and provider counts. Stop the test server before switching paths. Never attach old WAL files to the recovered copy.

## Preview and apply

```bash
pnpm --filter @pc-scout/server exec tsx src/inventory/maintenance-cli.ts compact 90 250
pnpm --filter @pc-scout/server exec tsx src/inventory/maintenance-cli.ts forget 42 105
```

- **compact** takes retention days and a batch limit from 1 to 1,000. The example selects at most 250 observations strictly older than 90 days. It protects each current offer and every observation referenced by a product, review decision, quote, sale, settlement, procurement record or estimate. Legacy sales remain protected even without a settlement proof. First-seen timestamps remain intact. The first available price may therefore be newer than the first time the offer was seen. SQLite can reuse freed space. File size may stay the same.
- **forget** takes an offer ID and its latest observation ID, both available from `GET /api/inventory`. A changed or missing offer stops the job. Check the preview for the affected sample count, products, specifications and independent offers requiring review. Forgetting the offer removes its entire timeline and catalog decisions, including linked valuation evidence. Retiring a product also removes its benchmarks. Independent exchange rates remain. A shared product survives if an independent, active automatic decision supports the identical identity. Otherwise its aliases and specifications are retired. Other sellers retain their offers and prices, with unsupported links sent to review.

To perform a reviewed change, append `--apply /private/new-prechange-copy.sqlite` with an unused backup path. Each applied batch requires its own snapshot. If that snapshot fails, the requested removal does not run. If another writer changes the source during backup, check the active database and retry with a new destination after all writers stop. Each job commits atomically. After interruption, rerun the preview. For large histories, repeat bounded compaction until the preview finds zero eligible rows.

## Scope and limits

These operations change logical inventory records. They retain run IDs for replay protection and historical provider counts. Those counts describe the original collection and can exceed the retained observation count after cleanup. Published numeric IDs are reserved after removal to prevent old links from opening unrelated data. The database retains no list of forgotten marketplace IDs. A new live search can rediscover the same public listing with a fresh local ID.

Copies outside this database, open browsers, temporary search sessions, SQLite journals and backups may contain older information. Keep recovery copies private and retire them according to your retention policy. Restoring an older copy can bring deleted data back. Reapply required removals before using a restored inventory. The tool makes no physical media erasure guarantee.

For optional compressed releases, see [archive enrollment and recovery](ARCHIVE.md). An enrolled ledger needs its separate current witness for normal operation. Enrolled snapshots must use guarded recovery. After any erasure, publish a fresh release before relying on restoration.
