# PC-57 · SQLite capacity and worker coordination

**Decision** — keep a single private local WAL database and normally run one scheduled worker. Multiple same-host processes can overlap. A second process can take over an expired lease. SQLite still serializes writes, and a busy writer can block a process's event loop. Avoid overlapping OS tasks, stop writers before [archive publication](ARCHIVE.md), and never share this file over a network. A distributed queue or warehouse would require separate migration work.

## Reproduction

Run from `apps/server` with the repository dependencies installed. Both scripts use disposable directories under the OS temporary directory, ignore the inventory path and make zero network requests. They exercise the real ledger with synthetic inputs. None of these rows qualify for product, source or price coverage.

```sh
node --import tsx bench/products.mjs 250000
node --import tsx bench/workers.mjs 32
node --import tsx bench/workers.mjs 128
node --import tsx bench/workers.mjs 512
node --import tsx bench/workers.mjs 1000
```

January 1, 2027, Linux x64, Node 24.24.0, shared runner, memory-backed temporary filesystem. These are individual runs under variable load. Local disk and network performance, host crashes, sustained traffic and cross-host workers remain untested.

## Distinct products

[Product harness](../apps/server/bench/products.mjs) grows one database by 250 distinct synthetic manufacturer part numbers per transaction. Each stage reopens the file and checks equal counts of products, keys, active product links, offers and observations, plus SQLite quick and foreign key checks. This controlled input cannot measure identification accuracy on real listings.

| Products = listings = observations | Closed bytes | Sampled peak file bytes | Cumulative ledger rows/s | Peak process RSS KiB |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 3,018,752 | 4,062,136 | 7,288 | 85,312 |
| 10,000 | 25,980,928 | 30,327,112 | 8,654 | 90,304 |
| 100,000 | 259,948,544 | 264,533,592 | 7,187 | 107,200 |
| 250,000 | 652,476,416 | 657,688,056 | 7,603 | 142,540 |

Rows/s divides total accepted rows by cumulative synchronous ledger write time. Input generation, checks and reopen time are excluded. Peak file bytes include sidecars sampled at batch boundaries. RSS is the process high-water mark through that stage. The harness stops at 250,000 products and checks a 1.5 GB file budget and 1.8 GB free-space reserve with a further 64 MB margin before batches.

[PC-55](SCALE.md) separately measured 1,000,000 observations on 100,000 listings in 1,176,211,456 bytes. At that width and ratio, multiplying by 100 gives about 118 GB before backup, WAL or temporary space. This is sizing arithmetic only. **One million distinct products, ten million listings and a hundred million observations remain untested.** The two benchmarks use different populations and must never be added together.

## Concurrent scheduling

[Worker harness](../apps/server/bench/workers.mjs) starts two child processes on one file. One reserves a request and pauses. The other cannot claim one millisecond before expiry, then takes the same run ID at expiry, reserves and commits. A stale write from the first process is rejected. Both reservations count and one observation survives. This checks lease fencing with controlled clocks. It does not promise exactly-once HTTP delivery after a crash.

The stress phase seeds one observation per hourly search. One eighth have an auction deadline within an hour at the first wave. Every simulated hour the two unpaced workers compete for the same global and single-source quota of one eighth of the searches. Each granted reservation produces one observation. Each denial defers the job, keeping its original wait. The benchmark bypasses HTTP, provider pacing and the worker's preliminary budget check to exercise contention on every claim. An extra SQLite trigger in the disposable database records lease order in the claim transaction.

| Searches | Claims A / B | Deferrals | Urgent first claims / reservations in wave 1 | Claim p50 / p95 / max ms | Reader samples | Reader p95 / max ms | BEGIN retries |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 32 | 169 / 87 | 224 | 4 / 4 | 0.858 / 6.338 / 122.932 | 521 | 0.097 / 2.833 | 0 |
| 128 | 500 / 524 | 896 | 16 / 16 | 1.087 / 3.660 / 132.876 | 1,942 | 0.047 / 17.689 | 0 |
| 512 | 2,236 / 1,860 | 3,584 | 64 / 64 | 1.550 / 5.542 / 846.435 | 9,127 | 0.056 / 19.318 | 0 |
| 1,000 | 3,196 / 4,804 | 7,000 | 125 / 125 | 2.692 / 10.752 / 2,109.787 | 25,774 | 0.061 / 52.924 | 15 |

Claim timing includes waiting and retries, excluding idle polls. In parallel, a third process holds a WAL snapshot per wave and repeatedly times a count of observations. It checks the original count within the snapshot and the exact quota-sized increment after release. Percentiles use nearest rank. These are short count queries, not dashboard latency. Long snapshots can delay checkpoints. During the 1,000-search run, the WAL alone reached at least 439,451,592 bytes despite a main file under 5 MB at that sample.

All four runs used eight waves. At 1,000 searches there were 8,000 claims, 1,000 granted reservations and 7,000 deferrals. Each of the 875 quieter searches won once before a repeat. After reopening, 2,001 observations had 2,001 distinct run IDs including the takeover and seeded rows. SQLite integrity and foreign keys passed.

**Ordering limit.** In a preliminary 512-search run only 63 of 64 urgent searches obtained the first wave's budget. A process can pause between claim and reservation while its peer claims a quieter search and spends the final slot. The instrumented rehearsal separately checks that all first claims up to the cap are urgent, at most one urgent job is displaced in this two-process setup, every wave stays at the exact cap and every search succeeds within nine waves. These are assertions about this synthetic workload. They provide no deadline guarantee under other timing, failure or quota patterns.

**Lock limit.** A preliminary 1,000-search run exhausted the one-second SQLite busy timeout while finishing a response. The [scheduled worker](SCHEDULED.md) now retries only an actual SQLite busy error (code 5) at `BEGIN IMMEDIATE`. In the largest instrumented run 11 claim, one reservation and three deferral retries were needed. The retry boundary excludes network work, transaction bodies and commit errors. Ownership and expiry are checked inside the acquired transaction using the current worker clock. The recorded response time stays fixed. Sustained contention can still exhaust all four attempts.

## When to change the design

These are proposed operating thresholds, not measured service commitments.

| Option | When to evaluate | Cost and constraint |
| --- | --- | --- |
| Current local SQLite WAL | Default while local scheduling and backup windows fit. Reduce to one worker on repeated lock exhaustion. | Low operating cost. Synchronous writes and full history scans compete for local resources. |
| Partitioned local history | Rehearse if a 30-day growth projection leaves less free space than a standalone backup plus measured WAL peak and restore workspace, or if maintenance exceeds the assigned window twice. | Keep the active ledger, identities, latest observations and queue together. Read-only time partitions reduce hot data size but require cross-period queries, erasure tracking and verified recovery. |
| Separate transactional queue and analytical warehouse | Rehearse before adding any remote worker, or if three consecutive collection windows reach 1 s P95 claim latency or 75 s P95 claim-to-commit time under normal operation. | A central lease authority, shared quota reservations and a transactional outbox add infrastructure and operating cost. Analytical reads can then scale independently of acquisition. |

Before any cutover, take a verified backup with writers stopped. Rehearse on a private copy with collection disabled. Preserve stable run and offer IDs, timestamps, consent, scopes, cooldowns, reservations, deletion watermarks and the [current archive witness](ARCHIVE.md). Compare counts by source and time, latest observations, distinct IDs, timelines and deletion behavior after restart. Shadow reads only until parity is exact. Switch one writer authority at a time after draining in-flight claims.

Stop immediately on any accepted stale token, duplicate window, quota breach, lost checkpoint, erased row returning or count mismatch. Route reads back to the verified local ledger. If writes occurred after cutover, keep workers paused and reconcile all later committed records, deletions and consumed budgets by stable IDs before reverting authority. An older backup alone cannot safely roll back newer writes or an advanced deletion epoch.

## PC-95 · Comparing reservation order on one host

**Keep one local authority and one normal writer.** The displaced reservation below justifies giving the urgent claimant its first budget decision in the claim transaction (PC-139). Centralizing the decision locally leaves no measured requirement for a remote broker. Defer remote rollout. PC-149 is a fault-injection rehearsal only unless a remote worker is separately justified and approved.

From `apps/server`, run `node --import tsx bench/queue-pressure.mjs 1000` for all twelve cases, or omit the argument for three small cases. The harness uses temporary synthetic SQLite files only. Each case allows 120 seconds, 768 MiB RSS, 512 MiB SQLite and sidecar space, a 16 MiB batch margin and 1,536 MiB free scratch reserve. Checks run between jobs. Timing assertions refuse a drain that would cross the modeled auction deadline. No wire requests are made.

The workload seeds deterministic IDs starting at zero, hourly intervals and a deadline one minute away for the first eighth. Source and global request caps both equal that eighth. A reader pins the initial observation count throughout the drain, checks its snapshot, then sees the exact committed increment after release. In every case a separate lease takeover at 90 seconds retains the run ID, spends both reservations and fences the delayed response. One committed observation survives the takeover. These older reservations expire before the pressure wave.

- **Single** pauses the first claimant for 50 ms. No other process can overtake it.
- **Fenced** pauses worker A after lease acquisition until a second independent worker thread has consumed the quota. Both connections then contend for remaining deferrals. This deliberately reproduces the race. It measures the consequence of an injected pause, not its frequency.
- **Authority** uses a serialized local simulation with two logical clients. A pauses after receiving its reservation. B drains remaining slots through the same authority before A commits. This assumes one decision maker and adds no network or broker cost. It does not exercise a remote lock or transaction across services.

The paired workloads use the same jobs and budgets. Pause duration and thread startup differ. Linux x64, Node 24.24.0, temporary memory-backed storage on a heavily shared runner, production queue at `741bd3d`, harness from PC-95.2. Claim latency includes lock and retry time. Commit latency spans the claim attempt through success and excludes deferred jobs. All percentiles use nearest rank. WAL is sampled before releasing the pinned reader.

| Jobs | Case | Slots | Missed deadlines | Claim p95 ms | Claim to commit p95 ms | Slowest claim ms | WAL bytes |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 32 | single | 4 | 0 | 55.489 | 96.937 | 84.362 | 3353712 |
| 32 | fenced | 4 | 1 | 301.913 | 94.547 | 306.304 | 3349592 |
| 32 | authority | 4 | 0 | 33.122 | 314.317 | 62.816 | 3353712 |
| 128 | single | 16 | 0 | 35.691 | 151.823 | 72.619 | 7271832 |
| 128 | fenced | 16 | 1 | 66.133 | 141.874 | 155.223 | 7292432 |
| 128 | authority | 16 | 0 | 38.306 | 298.112 | 270.153 | 7296552 |
| 512 | single | 64 | 0 | 51.891 | 45.906 | 408.254 | 33499752 |
| 512 | fenced | 64 | 1 | 108.362 | 103.266 | 664.78 | 33524472 |
| 512 | authority | 64 | 0 | 51.528 | 205.351 | 207.824 | 33442072 |
| 1000 | single | 125 | 0 | 47.852 | 54.96 | 982.26 | 62553992 |
| 1000 | fenced | 125 | 1 | 105.855 | 166.388 | 993.488 | 62455112 |
| 1000 | authority | 125 | 0 | 46.667 | 24.061 | 473.796 | 62397432 |

All twelve runs passed integrity and foreign-key checks with zero stale commits, duplicate awards, quota overruns, writer retry exhaustion or claims waiting at least one second. At 1,000 schedules, the two workers claimed 378 and 622 jobs. All fenced runs awarded IDs 1 through cap, excluding ID 0. Both other cases awarded IDs 0 through cap minus one. The displaced urgent job was deferred until the next hourly window, beyond its auction deadline. All remaining jobs reached a decision within 60 seconds. A single such wave cannot establish long-term fairness.

### Decision and reversal

Keep schedule consent, provider grants, tokens, cooldowns, reservation history and the run outbox under exactly one transactional writer authority. The ledger owns immutable observations, catalog relationships and deletion history. Any future analytical warehouse is a rebuildable read projection. Compare machine and storage cost, backup and restore workspace, peak journal, operations hours, network charges and dual-read migration time before changing architecture. This experiment incurred no managed-service charges and measured no cloud prices.

Use the thresholds above across three **normal** collection windows before proposing a separate queue unless adding a remote worker first. These forced-stall tests cannot satisfy that trigger. Repeated busy exhaustion calls for one writer immediately. Evaluate read partitions independently against the measured maintenance and 30-day capacity thresholds. During a transfer, stop claims, resolve outstanding deliveries, fence the old writer, record the last accepted token and reconcile every stable run, grant, erasure and spent slot. Resume under exactly one authority only after shadow-read parity. On mismatch hold dispatch and revert reads. Replay newer accepted results idempotently and reconcile spent slots and deletions before restoring writer authority.
