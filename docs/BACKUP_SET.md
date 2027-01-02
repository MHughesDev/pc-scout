# Offline backup sets and held recovery

This is a private, single-host Linux procedure using owner-only directories and a filesystem supporting durable links. Keep a separate, trusted copy of the digest returned by capture. It is the receipt for that set. An untrusted digest supplied with the files cannot establish their authenticity. Protect the entire set as sensitive data.

## Capture

1. Confirm backup and retention permission for the inventory and each named publication. Stop auto-start tasks, both [supervisors](HOST.md), the server, all one-pass workers, publication commands and maintenance jobs. Wait for clean completion. A surviving lease, outstanding sidecar, unknown scheduler schema or live writer requires investigation. Never remove a lock or sidecar to force success.
2. For an enrolled inventory, set the existing independent witness and [publish](ARCHIVE.md) a current release first. Leave the market argument off publication to keep downloaded files exclusively in the market copy. Keep the object store outside both profile roots. Unenrolled inventories omit both the witness and `archive` option.
3. Allow space for an inventory snapshot, SQLite temporary work, the selected publications, the applicable compressed release and a fresh restoration. Keep every path local, absolute and free of symlinks. Use a new destination under a private parent. From `apps/server` with Node 22.13 or later, adapt the example to explicitly authorized channels already used on this installation.

```sh
node --import tsx --input-type=module <<'JS'
import { backupSet } from './src/host/backup-set.ts'
const result = await backupSet({
  database: '/private/saved/inventory.sqlite',
  market: '/private/market',
  channels: ['catalog', 'weekly'],
  writersStopped: true,
  privateBackupApproved: true,
}, '/private/backups/new-set')
console.log(result)
JS
```

The market and inventory parent directories must match the actual profile roots. For enrolled capture add `archive: '/private/objects'` to the options. The independent publication and inventory locks block launches for both families during capture. The supervisor can create its ordinary lock databases. Source inventory and scheduler locks use SQLite transactions. A detached digest is returned only after all selected files pass validation and the receipt is flushed. A failed attempt can leave private, incomplete files. Keep them isolated and choose a new name.

The set includes a standalone inventory or the current approved archive objects, validated downloads for selected channels, and independent SQLite snapshots for the corresponding daily or weekly reservations. The private receipt records file hashes, channels, counts, latest run time and digests for run IDs, saved consent, spent requests and cooldowns. The current reader refuses ignored releases or publications outside its checked windows of 26 downloaded weeks and 31 downloaded catalog days. Preserve longer histories independently pending full validation. Uninitialized, incomplete or ambiguous scheduler evidence blocks capture. A channel using a shared publisher must account for the sibling's independent cooldown before resumption.

The witness, shared request authority, credentials, task definitions, logs, working files, unrelated files and external databases are excluded. Retain the current independent authorities. Never substitute an old one after a failure.

## Rehearse recovery

Keep all collection disabled. Use the current independent witness for an enrolled set. Choose a fresh destination outside every source and active root.

```sh
PC_SCOUT_MODE=fixtures node --import tsx --input-type=module <<'JS'
import { restoreSet } from './src/host/backup-set.ts'
console.log(restoreSet('/private/backups/new-set', '/private/drills/new-copy', process.env.SET_DIGEST))
JS
```

Set `SET_DIGEST` from the separate trusted receipt. Verified outputs are under `saved/inventory.sqlite` and `market` in the new directory. Bundled public references stay in the archive for separate release review. Restoration verifies consent before pausing all enabled searches on the new copy. Pausing can clear scheduling hints and page offsets. Requests, cooldowns and run IDs must still agree. No services start, no credentials are restored, and every result remains **hold**. Compare post-cutoff deletions, current grants, all publisher and sibling pauses, consumed quotas and the independent shared request authority before any human decision to resume. Earlier ordinary backups have no deletion fence. Do not activate either copy on uncertainty. Never run two writers against separate restored copies.

## Rehearsal evidence

Run `node --import tsx --test test/backup-set.test.ts`. The isolated Node 24.24 Linux rehearsal had one run, one enabled search, one saved request, one cooldown and two publication stores. The ordinary set contained 401,408 payload bytes. Its restore took 343 ms and the latest run was 1.618 s old at capture. The enrolled version with two tiny generated public files contained 44,768 payload bytes and restored in 596 ms with a 1.419 s run age. Each restored with matching consent before pause, zero enabled searches afterward and unchanged request and cooldown evidence. These measurements include file lengths excluding the receipt. The last run time only dates that run and does not bound other changes. Tests also reject changed inputs, missing reservations, invalid digests, interrupted work and an invalidated epoch. No live host, merchant or disaster-recovery guarantee was exercised.
