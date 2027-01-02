# Inspect a compressed archive offline

Stop publication and all writers first. Use the same private, trusted local filesystem and separate, current deletion witness as [archive recovery](ARCHIVE.md). From `apps/server` on Node 22.13 or later, run

```sh
PC_SCOUT_ARCHIVE_WITNESS=/private/authority/pc-scout.sqlite \
  node --import tsx src/inventory/archive-audit.ts /private/objects
```

This reads one approved v1 or v2 manifest and the referenced objects, with no extraction or deletion. It accepts the standalone rollback-journal witness created at enrollment. A missing release after erasure, a linked or busy witness with sidecars, and an invalid manifest all withhold totals. A second independent read checks authority, epoch and approved digest after the scan. The scan detects directory changes but cannot protect against an adversary writing in place or rolling back the witness. Keep both locations protected and idle.

| Exit | Status | Action |
| --- | --- | --- |
| 0 | verified | Referenced bytes pass inspection. Rehearse an actual recovery before relying on the release. |
| 1 | review | Referenced bytes pass, with other objects present. Identify their owners and retention obligations separately. |
| 2 | damaged | A referenced object is missing, corrupt or the reconstructed length disagrees. Preserve both stores. |
| 2 | unavailable, store-changed, authority-changed | No reliable scan. Check enrollment, permissions and writer activity before retrying. Never restore the witness from the archive. |

The aggregate JSON omits object IDs, paths, content and raw exceptions. A digest shared by multiple references consumes stored bytes once. Logical bytes sum all manifest file lengths. Distinct block bytes include only verified compressed blocks and exclude the separately measured compressed manifest and pages. Inflation limits are 1 MiB per block and 16 MiB for the manifest. An unreferenced file has a possible object name outside this release, with ownership unknown. Incomplete files include temporary links and staging directories. Uncertain bytes count regular file lengths outside verified evidence, including corrupt objects. Unknown directories and symlinks are never traversed. Their count appears under `unmeasuredEntries`. Missing objects have no measured size. No status authorizes reclamation.

## Reproducible evidence

Run `node --import tsx --test test/archive-audit.test.ts test/archive.test.ts` from the server package. In a disposable Node 24.24 Linux run with an empty ledger and two identical four-byte publications, 380,936 logical bytes across three references used two distinct blocks (19,367 compressed bytes) plus a 514-byte manifest. With the shared block missing, one failure left 19,343 verified bytes. With a 3-byte unreferenced file, 5-byte interrupted write, empty staging directory and 2 unrelated bytes, the scan reported 10 uncertain bytes and one unmeasured entry. Compression varies with the random lineage and date.

The tests also corrupt digests, inflate past the block cap, change authority mid-scan and reject duplicate paths. No merchant requests, restored stock, database schema changes or live acceptance follow from this check. To discontinue it, stop invoking the command. No services or new stores are installed.

## Retention review and synthetic quarantine

The optional `retentionPreview` function in `src/inventory/archive-retention.ts` takes a private, dedicated object directory and a signed-off local review. Keep that review outside the archive. A trusted operator must establish exclusive ownership, stop all writers, verify that holds are complete and select a positive grace interval in milliseconds. The API requires those confirmations and the current witness digest, review timestamp, held manifest IDs and retired manifest IDs with retirement times. Treat the IDs as private. The review expires after five minutes. It supports up to 100 earlier manifests per review and refuses incomplete history.

The read-only preview follows all data blocks and manifest pages for each reviewed generation. It counts compressed file bytes once, in priority order of current, held, within grace and candidate. An object still covered by any protected reference stays put. A held manifest from an earlier epoch proves reachability only. It never becomes a recovery option. A missing or foreign release, an unexplained file, interrupted work, multiple links, damage or an authority mismatch stops the review. A changed file set, grace transition or changed policy requires a fresh receipt. No preview permits removal.

Real object stores have no apply command. For a separately authorized, isolated rehearsal, the test suite generates its own witness, private inventory, mixed-format history and temporary quarantine. The apply exercise accepts no input paths. It rechecks the receipt under the authority lock, links before unlinking, recovers the approved release, reverses all moves and recovers it again. A crash between the filesystem operations can leave a second link. Preserve both locations for review. No automatic purge or physical deletion claim applies.

From the server package run `node --import tsx --test test/archive-retention.test.ts test/archive-audit.test.ts`. One Node 24.24 Linux exercise protected 20,292 current bytes and 581 additional held bytes. All three eligible objects totaling 695 bytes moved and returned. In a separate interrupted trial one 558-byte object moved and returned out of 696 eligible bytes. Both approved recoveries matched the original inventory totals and current fixture bytes in each trial. Changed authority and expired review cases refused the move. Numbers vary with the generated lineage and compression.
