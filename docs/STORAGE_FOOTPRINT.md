# Storage footprint and retention

Open **Data health → Collection → Storage footprint**. Reload the dashboard for a new reading.
The private health API returns aggregate numbers only. No option in the page selects paths,
visits a provider, takes a backup, or changes retention.

## What the numbers measure

- Logical size is SQLite page count × page size in the same read transaction as the retained
  product, listing and observation counts. Reusable bytes are free pages × page size within
  that total. Those pages can absorb writes without shrinking the file.
- The 7, 30 and 365 UTC day views use the last retained logical size sample for each day,
  captured when a run was recorded. Today's partial day is included. Net change compares
  the first and last sampled dates in the chosen range, including negative changes. Two
  sampled days are required. Expand daily values to isolate missing days. Empty dates,
  samples after the cutoff and inconsistent day stamps stay unknown.
- File lengths, allocated bytes (512 × filesystem block count) and available bytes on the
  database volume are current filesystem readings. The scan starts independently before
  the SQL read transaction. Files can change as it runs. Neither free pages nor WAL bytes
  should be added to the logical size as an estimate of data volume. Filesystem compression,
  shared extents and sparse files can change the relationship between lengths and allocation.
- The database, write-ahead log and shared memory file have separate rows. An absent sidecar
  in a measured directory contributes zero. Memory-only databases have no physical reading.
  An unavailable reading stays blank.

## Optional directory measurements

Set these environment variables on the existing private server only for dedicated local
directories. Use absolute, canonical paths to owner-only directories on POSIX. Check
subdirectories too. Omit any root that is shared, remote or contains unrelated material.

| Environment variable | Intended files |
| --- | --- |
| `PC_SCOUT_ARCHIVE_DIR` | Local retained archive objects |
| `PC_SCOUT_MARKET_DIR` | Configured market publications |
| `PC_SCOUT_BACKUP_DIR` | Private backup copies |

The meter requires explicit configuration, including when a publisher uses a default
location. Every regular file in each root counts, including manifests and control files.
It never examines file contents for this scan. Hard links count once per device and inode,
in table order among successful scans. Symlinks, nested filesystems and nonregular files
are skipped. Unsupported identity, missing privileges and inaccessible or overly deep
directories leave the class unknown. The scan budget is 20,000 entries across roots and
12 levels below a root. A partial scan never supplies a numeric total. Review links and
the scan limit before interpreting an empty or omitted class. Windows ownership checks
are unsupported.

## Comparing a maintenance operation

Use two closed, owner-private, unenrolled copies of the same inventory made immediately
before and after one authorized operation. Keep the same schema and stop collection
between copies. Follow the normal backup and erasure rules. Never retain a pre-removal
copy beyond its permitted lifetime or bypass an archive witness. Skip the comparison if
these conditions cannot be met.

From `apps/server` on a private POSIX host, use a new file in a private directory.
Replace the sample paths. The command only compares the copies.

```sh
umask 077
set -C
node --import tsx src/inventory/retention-effect.ts compaction \
  /private/before.sqlite /private/after.sqlite > /private/change.json
```

Choose `correction`, `compaction` or `removal`. The comparator checks matching run IDs
and clocks, no SQLite sidecars, schema, copy times and operation-specific changes.
Corrections increase operator decisions at constant offer and observation counts.
Compaction removes observations at constant offer count. Removal reduces both. An
unavailable comparison exits 2. No identifiers, filenames or raw rows enter the report.

Set `PC_SCOUT_RETENTION_REPORT` to the resulting private file to display before, after
and signed deltas. The browser receives only validated aggregate fields from a regular,
unlinked owner-private report of at most 8 KiB. Observe the file timestamps. The operation
is declared by the operator and the report cannot prove origin or attribution to one
change. Snapshot generation can repack pages. Comparison bytes describe the copies and
do not establish live disk savings or reclaimable archive bytes.

## Repeatable evidence

Run `node --import tsx --test test/footprint.test.ts test/data-health.test.ts ../web/test/storage-growth.test.ts`
from `apps/server`. Synthetic file lengths in class order are 16, 8, 0, 4, 0 and 3 bytes
with two backup hard links excluded. The WAL integration uses a real temporary SQLite
database. The retention case exercises a correction, compaction from two observations
to one and removal of the remaining offer. These fixtures establish counting behaviour
only. Actual capacity and a sustained growth rate require operator measurements.
