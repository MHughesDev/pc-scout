# Bounded inventory ingestion

Interactive collection buffers at most 500 normalized provider rows in the ledger collector. Larger streams switch to a private SQLite temporary database with a 2 MiB page cache, 128 MiB page limit, 256 KiB snapshot ceiling and 250-row staging transactions. The page budget covers staged rows and indexes. Temporary journals and SQLite runtime allocations are additional. A caller can select 1–500 rows per staging transaction. Ordinary small writes, file loaders and scheduled commits retain their existing direct entry points. Engine input and display buffers have separate limits.

Staging uses the ledger's source and kind checks and the same allowlisted observation projection as ordinary writes. The stage stores no queries or raw response bodies. It records accepted rows in arrival order with a unique source and external ID pair. Invalid or out-of-scope rows do not claim that key. The final provider report controls inclusion. A cached provider contributes only diagnostics, even if earlier projected rows looked fresh. Provider quality reason codes pass through unchanged. A failed stage is closed, the collector reports failure and no partial stage is published.

Only the final transaction allocates inventory IDs, advances a fenced checkpoint, updates catalog decisions and evaluates local alerts. Staging holds no inventory write lock. The final transaction still scales with accepted rows and can block other writers. Finishing a failed search retains eligible partial observations under the existing error outcome. This differs from an incomplete stage with no terminal event. Temporary files are managed by SQLite and are not checkpoints. On interruption, reopen the ledger, inspect the stable run ID and submit the same input again if available. An already committed run returns replay. The staging store never automatically resumes an uncommitted interactive search. Closing an abandoned stage discards all of its temporary data. On repeated capacity failures reduce the query size or fan-out and confirm private temp storage before retrying.

## Rehearsal

From `apps/server`, run `node --import tsx bench/ingestion.mjs` and `node --import tsx --test test/ingestion.test.ts test/inventory.test.ts`. The synthetic benchmark runs five 500-row searches per case and compares exact ordered observation, offer, product and run identities, prices and provider rejection accounting on an independent connection. Each case accepted 2,235 rows, rejected 150 invalid URLs and counted 115 repeated keys. Zero parity differences. No provider calls. A child killed immediately before commit left zero observations and decisions. One killed immediately after commit left one of each. In both cases a retry ended at one of each, with passing SQLite integrity checks.

Observed on a busy shared Linux x64 runner with Node 24.24.0, local temporary memory-backed storage. Timings are sums in milliseconds except the max column. Normalization includes generating the synthetic fixture. Projection measures observation validation. Catalog and commit times are included in the final transaction. End-to-end accepted rows/s includes generation, staging and synchronous writes. RSS is the process high-water mark through the case.

| Path | Rows/s | Normalize | Project | Catalog | Commit | Max final transaction | Max stage bytes | RSS bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct | 456 | 3120 | 211 | 699 | 19 | 637 | 0 | 111706112 |
| 25 rows | 714 | 1858 | 122 | 559 | 15 | 613 | 647168 | 119136256 |
| 100 rows | 670 | 1823 | 106 | 452 | 31 | 349 | 647168 | 159768576 |
| 500 rows | 666 | 2061 | 107 | 402 | 41 | 331 | 647168 | 168120320 |

All cases sampled 4,185,952 WAL bytes after writing. Run order, warmup and competing processes affect this comparison. No production speedup or RSS reduction follows from these samples. The reason to stage is to bound retained incoming listings and perform projection outside the final writer lock. Revert the collector to direct ingestion after draining in-flight runs if this path fails operational checks. No inventory migration or rollback is required.
