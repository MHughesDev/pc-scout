# Offline compressed inventory releases

PC-56 is an explicit opt-in for a private, single-host installation. Use it only with trusted local paths and a current backup. Enrollment changes how this database opens, deletes and recovers. Ordinary installations are unchanged. PC Scout never starts an archive job automatically.

## Before enrollment

Stop the server, workers and publication refreshes. Check the latest schema with the current application. Keep administrative access to an independent, durable witness file protected against deletion or rollback. The witness holds a random inventory identity, a deletion epoch and one approved manifest digest. Store it separately from the archive. Its parent must already exist. The witness file must initially be absent. **A missing or stale witness can prevent opening and restoring an enrolled database.**

Keep both stores private. Compression and integrity hashes provide no confidentiality. The archive can contain local search terms, source evidence and identifiers. Use encrypted storage with a retention policy appropriate to the source permissions. Retire older unenrolled backups according to that policy. They have no retroactive deletion protection.

## One-time enrollment and regular publication

From `apps/server`, set the same absolute witness path for every process using this inventory. Use a private existing directory for objects. These examples assume POSIX paths.

```sh
export PC_SCOUT_ARCHIVE_WITNESS=/private/authority/pc-scout.sqlite
node --import tsx src/inventory/archive-cli.ts enroll /private/scout/inventory.sqlite
node --import tsx src/inventory/archive-cli.ts publish /private/scout/inventory.sqlite /private/objects /private/scout/market
```

The last argument is the optional root for downloaded market releases. Publication always captures the standalone SQLite snapshot and selected bundled market, certification and component files. It includes the history files in the specified download directory even if current API windows omit them. It skips unrelated files, download locks, reservation databases, external benchmark databases, credentials and private receipt documents. Back up those separately where permitted. Use the matching application revision and keep publisher license notices with the material. No archive permission to redistribute is implied.

Repeat only the publish command after new observations or before a planned recovery exercise. Allow space for a standalone inventory and SQLite temporary work. The tool holds the writer lock while validating and publishing. It reads every input and verifies reused chunks. It stores gzip objects by SHA-256 of their original bytes. A 1 MiB block limits decompression for each object. Manifest size is bounded to 16 MiB. The witness advances only after successful publication. Interrupted publication may leave unreferenced blocks. No garbage collection or automatic rotation runs. Deletion prevents managed recovery of old releases but does not physically purge older objects or the operator's raw backups.

## Recovery and deletion

```sh
node --import tsx src/inventory/archive-cli.ts recover /private/objects /private/new-recovery
```

Recovery uses the current witness. It cannot select an earlier manifest. It checks each digest and size, the inventory identity, epoch, SQLite integrity, foreign keys and table counts before linking to a new directory. Inventory is linked last. A partial destination must be kept separate and inspected. Never point an active writer at an incomplete recovery. Public evidence is staged under `published` and downloaded releases under `downloads`. Review them against the application release before use. The recovered `inventory.sqlite` requires the original witness. Keep one active copy. Do not run a recovered copy and the original concurrently.

Explicit offer or saved-search deletion and history compaction that removes rows invalidate the manifest before committing the deletion. **Publish again after erasure.** Raw restore refuses enrolled files. A separate administrative backup made by offline maintenance still exists and must be protected. Opening an older enrolled database against the current authority fails. If an inventory commit fails after witness advancement, recovery remains blocked. Preserve both files and reconcile the failed transaction independently before any migration to a fresh lineage. Never decrement the witness, copy it from the archive or silently re-enroll. The guard assumes a trusted operator, an independent current witness and all writes through the application. Direct manipulation of SQLite files or rollback of the witness itself defeats that assumption.

## Local evidence

On January 1, 2027, a disposable empty ledger and 79 bundled files on the PC-56 branch produced 14,337,016 source bytes across 80 files. The first object directory used 2,516,639 bytes by file length. Repeat publication added 4,323 bytes. All 80 recovered with zero observations. Tests also exercise multiple chunks, a lost block, a corrupt block, interrupted publication, saved-search and offer erasure, compaction, an older raw copy and interruption between witness and inventory commits. These numbers are for that release mix only. Historical SQLite compression depends on the actual inventory.
