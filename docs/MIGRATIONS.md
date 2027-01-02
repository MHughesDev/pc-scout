# Planning and rehearsing an inventory upgrade

PC-137 keeps the inventory at version 10. No new version is reserved. Run the following command in `apps/server` on a trusted private local filesystem with **all writers stopped**. The last argument in this example keeps 512 MiB free after the planning allowance.

```sh
node --import tsx src/inventory/migration-plan-cli.ts /private/scout/inventory.sqlite 536870912
```

Supply the current independent `PC_SCOUT_ARCHIVE_WITNESS` for an enrolled database only. The command opens standalone inputs read-only and rejects SQLite sidecars. Do not delete sidecars to satisfy this check. Drain connections normally. After an interrupted writer, use SQLite recovery and [verified snapshots](MAINTENANCE.md) first. The files must remain offline throughout inspection because immutable reads assume no writes. An unenrolled inventory cannot have a configured witness.

Exit 0 reports pending migration numbers, known table counts, installed optional extension names and space in bytes. Exit 2 holds the upgrade. Inspect permissions, sidecars, schema, archive enrollment and available space privately. A version zero database must be empty. Future versions are refused before persistent journal changes. No extension installer runs during planning. This check measures space on the inventory volume and requires four current file lengths for a backup, rollback copy, WAL and index work plus 16 MiB and the operator reserve. It is a screening estimate. Check any separate backup and temporary volumes and budget for actual row widths before proceeding.

Back up using compatible software. Rehearse in new private paths with workers paused. Open the copy with the target version, verify integrity, foreign keys, stable IDs, projection values, installed extensions, saved consent, spent quota and the deletion epoch before authorizing a restart. Alerts become core tables at v8. Valuation and benchmarks install separately on demand. A failed extension install rolls back its transaction independently. Preserve both copies and reconcile the cause before retry. Never decrement user_version, replace an authority, or use a stale copy after later writes or erasure. Follow [guarded recovery](ARCHIVE.md) for enrolled stores.

## Synthetic matrix

Run `node --import tsx --test test/migrations.test.ts` from `apps/server`. Linux x64, Node 24.24.0, shared tmpfs, January 1, 2027. These small generated fixtures exercise DDL and preservation, with no network or real collection. Each row aggregates all valid combinations for one starting version. Row counts include bundled reference records seeded on open (237 added per fixture in this run). SQLite integrity and foreign keys passed in all 51 cases. All 43 upgrades interrupted immediately after writing the final version marker rolled back. Retried upgrades matched clean upgrades and their second opens, excluding the load time of newly seeded hardware. The interruption is a thrown exception in the transaction, not a power-loss test.

| Version | Cases | Rows before → after | Closed bytes before → after | Sum of retry opens ms | Max writer lock ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 | 1 | 0 → 237 | 4096 → 380928 | 48.81 | 48.54 |
| 1 | 2 | 14 → 488 | 192512 → 823296 | 21.79 | 24.13 |
| 2 | 4 | 42 → 990 | 577536 → 1683456 | 161.16 | 63.50 |
| 3 | 4 | 54 → 1002 | 704512 → 1683456 | 56.59 | 88.91 |
| 4 | 4 | 58 → 1006 | 737280 → 1683456 | 50.18 | 20.64 |
| 5 | 4 | 62 → 1010 | 819200 → 1683456 | 57.69 | 106.15 |
| 6 | 4 | 86 → 1034 | 1097728 → 1753088 | 48.99 | 34.94 |
| 7 | 4 | 86 → 1034 | 1114112 → 1753088 | 43.97 | 23.58 |
| 8 | 8 | 184 → 2080 | 2646016 → 3506176 | 107.66 | 21.17 |
| 9 | 8 | 216 → 2112 | 2818048 → 3506176 | 53.25 | 9.21 |
| 10 | 8 | 216 → 2112 | 2818048 → 3506176 | 71.51 | 18.82 |

Lock duration spans successful BEGIN IMMEDIATE through COMMIT or ROLLBACK, including fixture extension installation and all opens. Host contention affects these times. Separate cases cover failed extension setup, an advanced witness, unsupported versions, unexpected sidecars, and low space.
