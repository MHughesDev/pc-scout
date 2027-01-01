# PC-18 · Reproducible delivery and scale

## Clean checkout

Use Node.js 22.13 or later with built-in SQLite. The measured environment used Node.js 22.24.0 on Linux x64. Corepack reads the pnpm version pinned in the root package. The initial installation needs access to the dependency registry. Tests, builds and synthetic measurements use no live providers.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm verify
pnpm bench:scale 100000
pnpm bench:events
```

The [offline workflow](../.github/workflows/offline.yml) runs against PRs targeting Main and pushes to Main. A newer commit supersedes a pending PR check. Verification covers workspace typechecking, offline tests (including file-backed SQLite migration and recovery), and the production web build. The workflow has read-only repository access, uses fixture mode, and never deploys. Use the manual **scale** option or run `pnpm bench:scale 1000000` for a full rehearsal. The default local maximum is 100,000. Allow several GB of free temporary space for the largest run and SQLite sidecars.

## Measurement method

[Scale harness](../apps/server/bench/scale.ts) creates a separate temporary database per size and ignores `PC_SCOUT_DB`. It clones normalized, synthetic memory offers for five source IDs. A batch contains 500 distinct offers. Each cohort is revisited ten times, so one million observations represent 100,000 offers in 2,000 transactions. The ledger runs its normal live-write path with no network requests. Only the generated temporary directories are removed.

- Writer throughput divides accepted rows by cumulative time inside synchronous ledger writes, including validation, projection, catalog decisions, quality accounting and commits. Input generation, replay, closing and reopening are excluded.
- Size is the closed main file. Peak RSS is the highest process resident set sampled at batch boundaries, including runtime and earlier stages in the same process. It excludes short-lived peaks between samples.
- Read timings use a warm-up and 21 samples after reopening. The page is the second 30-row keyset page. The timeline has ten points. A missing literal substring forces a full current-title check. Summary timings represent repeated reads without intervening writes.
- To isolate the cost of SQLite foreign-key checks, a separate connection with enforcement on deletes 100 superseded, unreferenced samples inside each rolled-back transaction. This measures the deletion step only. Real maintenance also selects rows, backs up and commits.
- Correctness assertions guard counts, restart, replay, ordering, history depth and foreign keys. The regression suite checks that SQLite searches the child-key index. Timings are observations from shared CI runners, with no wall-clock pass thresholds.

## Database results

[Paired CI run](https://github.com/MHughesDev/pc-scout/actions/runs/53097314671) used the same harness on the same runner, first [Main with PC-10](https://github.com/MHughesDev/pc-scout/tree/56f326ca28fca40742370339094fef38f0dec9e4) and then [the optimized ledger](https://github.com/MHughesDev/pc-scout/tree/70e47922bf22a24a2b8db6bf202bd6a4dc047ba8). Both used Node 22.24.0 and pnpm 10.33.0. These are generated snapshots of one shape. Real row widths, source counts, concurrent load, disk performance and free space will vary.

| Observations | Ledger | File MiB | Peak RSS MiB | Rows/s | 500-row write p50 / p95 ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 10,000 | Before | 9.25 | 112.90 | 36,825 | 11.907 / 19.148 |
| 100,000 | Before | 90.67 | 141.90 | 41,422 | 11.469 / 15.4 |
| 1,000,000 | Before | 911.82 | 167.86 | 40,329 | 11.791 / 15.701 |
| 10,000 | After | 9.30 | 108.80 | 43,657 | 11.061 / 13.766 |
| 100,000 | After | 91.21 | 134.36 | 48,437 | 9.679 / 13.279 |
| 1,000,000 | After | 917.39 | 166.24 | 46,425 | 10.013 / 13.737 |

All values in the following table are p50 / p95 milliseconds.

| Observations | Ledger | Page | History | Title miss | Repeated summary | Delete 100 and roll back |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 10,000 | Before | 0.28 / 0.348 | 0.113 / 0.128 | 0.341 / 0.36 | 0.012 / 0.016 | 2.073 / 2.112 |
| 100,000 | Before | 0.27 / 0.289 | 0.116 / 0.132 | 4.475 / 4.548 | 0.425 / 0.446 | 18.965 / 19.147 |
| 1,000,000 | Before | 0.277 / 0.407 | 0.121 / 0.144 | 54.889 / 55.508 | 5.159 / 6.554 | 270.428 / 271.091 |
| 10,000 | After | 0.272 / 0.309 | 0.121 / 0.197 | 0.19 / 0.209 | 0.004 / 0.007 | 0.182 / 0.207 |
| 100,000 | After | 0.266 / 0.288 | 0.118 / 0.137 | 1.376 / 1.422 | 0.004 / 0.007 | 0.199 / 0.237 |
| 1,000,000 | After | 0.364 / 0.609 | 0.12 / 0.138 | 18.852 / 19.035 | 0.004 / 0.005 | 0.22 / 0.252 |

At one million observations the paired run gained 15.1% write throughput and used 0.61% more disk space. Median page latency increased by 0.087 ms. The change in peak RSS was small. Separate runners gave different absolute timings, so use the paired workflow for comparisons. These measurements precede the addition of PC-14 valuation tables to this branch.

### What changed

- Schema v7 indexes `offers.latest`. On deletion SQLite changed from `SCAN offers` to `SEARCH offers USING COVERING INDEX offers_latest`. This removed a per-observation scan over all current offers.
- The migration backfills a lowercase title on each current offer. Subsequent writes update it alongside the latest observation. A literal substring miss still scans current titles but avoids reading every historical snapshot. History continues to use each observation's own title. Matching retains SQLite's existing case handling.
- Prepared statements stay with each ledger connection. Each immediate transaction reads the next offer and observation IDs above both live rows and deletion watermarks. A retry or competing writer obtains fresh values. The current product identity comparison avoids transferring and decoding an entire decision record.
- Repeated summary reads reuse counts until SQLite reports a local change or a commit from a different connection. The first read after a write still counts rows. WAL allows readers to retain a consistent snapshot while a writer commits. One connection writes at a time. Synchronous writes can block the event loop, and a competing writer can wait up to one second for the SQLite lock. No durability settings were relaxed.

## Search delivery

[Event harness](../apps/server/bench/events.ts) uses generated normalized offers with four engine workers, 250 rows per synthetic provider, grouping off and a 500-row display limit. After warm-up it alternates policies and reports the median of three samples for each. The [measurement run](https://github.com/MHughesDev/pc-scout/actions/runs/53097873928) compares the former in-memory event array and serialization on replay with the current search store in one process.

| Offers | Replay policy | First matched batch ms | Engine completion ms | Estimated retained MiB | Replay KiB | Late replay ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | Original | 16.73 | 73.96 | 1.67 | 1619.3 | 8.85 |
| 1,000 | Compact | 16.69 | 73.08 | 2.04 | 538.5 | 0.25 |
| 10,000 | Original | 14.59 | 476.22 | 14.88 | 11435.6 | 61.7 |
| 10,000 | Compact | 16.56 | 493.92 | 0.57 | 559.1 | 0.26 |

First result and completion include normalization and engine processing through the event callback. Replay writes to an in-process sink. These timings exclude network, browser rendering and SQLite. The memory estimate uses the drop in post-GC heap plus array-buffer bytes after clearing the completed replay. Garbage collection, buffer pooling and runtime allocations make it approximate. Replay bytes measure the serialized stream directly.

Storage receives every original normalized provider batch before any compaction. Interactive previews include only matching IDs up to the requested display limit. The store encodes each frame once, keeps the latest progress and per-provider status, and discards superseded previews once the authoritative result snapshot arrives. Late clients still receive that full snapshot and terminal inventory outcome.

For 10,000 offers, encoding during search added 1.97 ms to the first matched batch and 17.70 ms to completion in this run. One subsequent replay saved 61.44 ms. At 1,000 offers the measured retained memory increased by 0.37 MiB despite fewer serialized bytes. Small-run memory savings are uncertain.

## Operating limits and isolation

This release supports one trusted user per local installation. On a shared workstation run one instance per user under separate OS accounts, with separate private database directories, API and web ports, and distinct credentials. Keep the API and Vite on loopback. There is no shared-database tenancy, remote hosting mode or TLS termination. Do not forward the ports to other machines.

- `PC_SCOUT_HOST` accepts `127.0.0.1` (default), `localhost` (mapped to IPv4 loopback) or `::1`. If changing ports or using IPv6, set `PC_SCOUT_API` for Vite to the matching loopback HTTP origin. The proxy preserves the browser's Host. The API checks the actual peer, Host, browser Origin when sent and Fetch Metadata. Forwarded IP headers cannot grant access.
- Set `PC_SCOUT_ACCESS_TOKEN` in the server environment to require authentication on all routes. Use a unique random secret of 32–256 visible ASCII characters without spaces. Browser Basic authentication uses username `scout` and the secret as password. Script clients may send `Authorization: Bearer <secret>`. Keep credentials out of URLs and the web build. Changing the secret requires restarting the server. Without this setting any local process can call the local API. Browser origin checks alone do not isolate OS users.
- Browser searches set an HttpOnly, SameSite=Strict cookie scoped to that search's stream path. Replaying another browser's search ID without its cookie returns 404. Script clients without browser Origin and Fetch Metadata use the local installation identity and must keep search IDs private. Inventory, saved searches and valuations belong to the installation. Browser tabs within an installation share them.
- Each server permits 64 open sockets, 600 requests and 12 interactive search submissions in a rolling minute. Excess requests receive 429 with a retry delay. The API uses a 32 KiB body limit (saved searches use 24 KiB), 15-second request timeout and 75-second idle timeout. Interactive searches allow four concurrent runs, at most 60 seconds of provider work, 500 rows per provider and 2,000 displayed rows. Processing, ranking and committing can extend beyond that provider deadline. [Scheduled collection](SCHEDULED.md) has separate outbound budgets.
- Each search supports four simultaneous event readers. Backpressure pauses a blocked reader, which resumes from the latest retained frames on drain. A 30-second stall disconnects it. The store holds up to 32 sessions for up to ten minutes from creation. Idle replays are evicted under pressure with a 64 MiB target. Active readers, running searches and the newest completion can temporarily exceed that target. Grouped rows may retain many underlying sources.
- The provider response cache is limited to 5,000 entries and a 32 MiB estimated payload budget. Oversized entries are skipped. Oldest insertions are evicted first. These limits do not cap total process memory, transient network bodies or the engine's working set.

## Recovery

Back up before upgrading. Follow the [maintenance procedure](MAINTENANCE.md) with writers stopped, private absolute paths and unused backup and restore destinations. Restore into a separate file and open it in fixture mode with scheduled collection disabled. Confirm offer counts, a timeline, a product decision, provider counts and saved-search settings before switching paths. Retain the original until validation succeeds. Never copy or replace an active SQLite file or mix it with sidecars from a different copy.

The offline suite covers a v1 upgrade, rollback during the v6-to-v7 title backfill, backup and restore of a v6 file, upgrade on reopen, a child process exiting during uncommitted WAL writes, contention between connections, a reader's stable snapshot, and idempotent retry. For a busy writer, release the competing transaction and retry the same run ID. A failed interactive write is reported to the session and counted by health checks. There is no durable retry queue for uncommitted interactive results. Scheduled work uses its own leases and checkpoints.

## PC-55 · ordered title filtering and concurrent reads

The v10 migration replaces the time-order index with `offers_seen(last_ms DESC, id DESC, title_lower)`. SQLite can discard nonmatching titles directly from the ordered index before looking up the offer or joining observations. A cursor can still seek to a time and ID. A substring miss scans the whole relevant index. It remains linear in current listings. History and provider-specific indexes are unchanged. The upgrade needs temporary space for the replacement and journal. Run the documented backup first.

Run from the server directory on a disposable machine with at least 2 GiB free in its temporary directory.

```sh
PC_SCOUT_BENCH_HEALTH=1 PC_SCOUT_BENCH_COMPARE=1 PC_SCOUT_BENCH_WINDOW=1 node --import tsx bench/scale.ts 1000000
```

January 1, 2027 on Linux x64, Node 24.24.0, shared runner and temporary memory-backed filesystem. Every size starts with a new SQLite database, one current listing per ten observations and 500 rows per transaction. The health exercise includes both write time and observation time. The paired probe changes only the index on identical data, in the same process, with 21 timed reads after warmup per variant. Milliseconds below show median / nearest-rank P95.

| Observations | Old title miss | New title miss | Old page 2 | New page 2 | Index rebuild ms | Full health ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 0.225 / 0.433 | 0.268 / 0.637 | 0.586 / 1.055 | 0.520 / 1.130 | 1.06 | 292 |
| 100,000 | 3.192 / 4.182 | 1.529 / 1.622 | 0.637 / 0.705 | 0.546 / 0.610 | 5.76 | 1,431 |
| 1,000,000 | 33.150 / 45.376 | 16.402 / 17.019 | 0.659 / 0.726 | 0.655 / 0.735 | 60.89 | 4,557 |

The small title test regressed. In the initial million-row run before the paired probe, the same v10 search measured 18.989 / 56.717 ms. Host load, cache and index layout matter. The paired result alone does not predict production tail latency. The v10 migration regression also exercises literal percent signs and underscores, tied timestamps, source filters, restored files, foreign keys and an indexed cursor.

| Independent million-row write runs | Bytes | Peak write RSS bytes | Rows/s | Batch ms p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| PC-52, schema 9 | 1,167,548,416 | 284,704,768 | 15,038 | 25.674 / 69.511 |
| PC-55, schema 10 | 1,176,211,456 | 330,342,400 | 17,894 | 22.484 / 46.134 |

The additional 8,663,040 bytes are about 87 bytes per current listing in this corpus. Wall-clock throughput varied under concurrent builds. No write-speed improvement is inferred. At one million observations the reopened ledger verified 100,000 listings, 10 observations on the sampled timeline and zero verified stock. A separate WAL reader retained its original snapshot during a 26.12 ms write, then counted 1,000,500 observations in its next transaction. The 500 extra rows exist only for the concurrency check. All temporary databases were removed. The run did not test ten million listings, a hundred million observations, cross-machine writers or disk durability under power loss.

## PC-57 · Worker contention and distinct products

The [worker capacity decision](WORKER_CAPACITY.md) adds independent tests of 250,000 distinct synthetic manufacturer part numbers and two competing local workers with up to 1,000 schedules. It covers reader latency, reservation overtaking, lock recovery and conditions for evaluating partitioning or a separate queue.
