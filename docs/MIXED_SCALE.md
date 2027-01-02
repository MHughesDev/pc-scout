# Mixed inventory rehearsal

PC-94 measures a **single population** with ten seller listings per manufacturer part number and ten observations per listing. Every stage starts empty. No provider adapter, scheduler, configured inventory path, dashboard or health report participates. The normal live ledger accepts synthetic runs only inside a newly created temporary directory. Closing the stage removes that directory.

From `apps/server`, run the appropriate ceiling. Every larger ceiling includes smaller stages first.

```sh
node --import tsx bench/mixed.mjs
node --import tsx bench/mixed.mjs 100000
node --import tsx bench/mixed.mjs 1000000
```

Each stage uses 250-row transactions and an event clock beginning at 2026-01-01 UTC, advancing one second per run. Each cohort carries 25 generated memory-kit MPNs. Offers have unique external IDs, repeated stable keys and rising prices. Adapter fetches and currency conversion are excluded. After one seed commit a second thread opens an independent ledger connection, measures one page of 30 current offers, offer 1's timeline and a literal search miss, then signals readiness. It repeats at 10 ms intervals plus read time throughout the remaining writes. Each read statement sees its own snapshot. Short first-cohort histories can enter the timing.

Each stage reserves 1,536 MiB of free temporary space and budgets 2,560 MiB for SQLite including sidecars, 768 MiB process RSS and 300 seconds. A further 64 MiB must fit before each 250-row batch. The harness also checks between phases and replay batches. These are sampled stops. They cannot preempt one synchronous SQL call or constrain other processes on the volume. Budget stops return exit code 2 and keep `lastVerified` at the prior successful stage. Accepted rows in an interrupted stage do not count. Run on private disposable storage with spare physical memory for any memory-backed filesystem. Larger stages stay outside default CI.

The writer closes before reopening the file and replaying **every** run ID. Each replay must return zero additions. A fresh read-only connection checks counts, ten active members per product, expected product association, ten observations per offer, exact latest links, dates, prices, SQLite quick check and all foreign keys. Assertion failures are errors, never passes. Recovery time to first summary and history read excludes replay and the independent scan.

## Local evidence

Writer throughput divides accepted rows by time inside ledger writes. Total time includes generation, concurrent reads, thread startup, reopen, replay and checks. Latencies are milliseconds at nearest-rank p50 / p95. File and process peaks are sampled. Capacity on local SSDs, power-loss durability and unconstrained production traffic require separate evidence.

Measured against `741bd3d` on a busy shared Linux x64 runner with Node 24.24.0 and memory-backed scratch. Both verified stages had zero replay additions, zero unmatched listings, and successful foreign-key and SQLite quick checks. The 100,000-observation file averaged 1,538 bytes per observation including indexes and current listings.

| Products / listings / observations | Writer rows/s | Batch ms | Page ms | Timeline ms | Literal miss ms | Reads per type |
| --- | ---: | --- | --- | --- | --- | ---: |
| 100 / 1,000 / 10,000 | 1,241 | 97.409 / 775.153 | 1.550 / 31.121 | 1.107 / 38.186 | 0.492 / 21.105 | 164 |
| 1,000 / 10,000 / 100,000 | 2,134 | 65.382 / 322.610 | 1.511 / 31.907 | 1.078 / 26.900 | 2.712 / 34.012 | 1,182 |

| Observations | Total seconds | RSS bytes | WAL bytes | SQLite peak bytes | Closed bytes | Reopen ms | Replay ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 14.33 | 152,707,072 | 5,055,272 | 19,706,664 | 15,708,160 | 19.91 | 42.43 |
| 100,000 | 53.60 | 209,354,752 | 5,883,392 | 157,902,336 | 153,800,704 | 6.28 | 59.77 |

In an earlier attempt the host killed the million-observation process during heavy parallel work. A read-only reopen counted 3,800 products, 38,000 listings and 380,000 observations. That incomplete population was discarded. It did not pass replay and integrity checks. Individual stage reports now flush to stderr on completion, and the million-row stage stops if free host memory falls below 2 GiB. These results do not establish million-row capacity under this workload. The earlier [scale test](SCALE.md) used a different population and read mix. Do not add its totals or compare throughput as an optimization result.

## PC-150 recovery and target-volume acceptance

The ordinary PC-94 command verifies each population against a single ledger. The recovery drill additionally creates a standalone backup and restores into an unused file. It reopens the restored file, repeats the full replay, recounts from read-only connections and compares all supported table counts, membership, every latest link and price, foreign keys and SQLite integrity. The first two sizes are safe rehearsal options when the stated space and memory are available.

```sh
# From apps/server. Arguments are observations, scratch MiB and seconds per stage.
node --import tsx bench/mixed.mjs --recovery 10000 512 300
node --import tsx bench/mixed.mjs --recovery 100000 1536 900
```

Use an isolated temporary filesystem with hard links, owner-only access and no configured archive witness. Never select an inventory folder as scratch. Host-level resource limits remain necessary. SQLite integrity and backup calls are synchronous, and between-phase checks cannot interrupt a running call. Measure CPU contention and reserve physical RAM as well as file space on tmpfs. The 768 MiB process limit does not cover tmpfs. The host must have at least 2 GiB free memory during million-row or larger runs. Keep an extra 1,536 MiB free on the filesystem throughout. The harness samples main files, sidecars and both recovery copies. A temporary journal or an in-flight backup can exceed a sampled peak.

Every stage starts with empty private scratch. Admission projects the previous verified file width at the next row count with 20% headroom per copy, four copies for live, backup, restore and rollback space, twice the preceding WAL peak or 64 MiB (whichever is larger), and another 64 MiB margin. Elapsed time is projected from the prior stage with 25% headroom. The first 10k projection uses the PC-94 100k baseline. Projection is a refusal threshold, never proof of capacity. Before backup and restore, the actual file width is checked again. Growth, recovery scans and contention can exceed these estimates. Each stage emits its own JSON object to stderr. Only a successful backup, restore, recount and replay advances `lastRecovered`. Exit 2 is a resource stop, including when no target fits. A killed process can leave temporary files. Confirm that the job is stopped and identify its private synthetic workspace before removing it.

### Private host procedure

Only with an approved isolated host, measured capacity budget and trial window, use `--private-host` with a ceiling of 1000000, 10000000 or 100000000 and the approved scratch MiB and seconds per stage. The switch represents the operator's confirmation. It provides no hosting, access or billing authorization. A ceiling includes every smaller stage in ascending order. A failure ends the sequence. The upper limits are 2 TiB scratch and seven days per stage. At 1,538 bytes per row, the 100M population alone would occupy approximately 154 GB. Four copies with headroom would require about 739 GB plus WAL, operating reserve and any separate host needs. This is sizing arithmetic only.

Record Git revision, CPU model, storage type, free memory, core count, Node and SQLite versions, block device and mount limits, actual host cost if any, and both output streams alongside an operator approval record. The final target requires 1,000,000 products, 10,000,000 scoped listings and 100,000,000 observations in one recovered population with zero added replay rows. Independent earlier populations cannot satisfy that requirement. The temporary file drill uses ordinary standalone SQLite recovery. Enrolled archives and witness-based disaster recovery need their own separate rehearsals.

### Measured recovery baseline

PC-150 harness against `4974653`, Linux x64, AMD EPYC 9V74, 9 available CPUs, 10,451,402,752 bytes host RAM, Node 24.24.0 and SQLite 3.54.1. This shared scratch runner used tmpfs with a nominal 4.9 GiB limit. The second recovery command above ran with 1,536 MiB scratch and 900 seconds per stage. No merchant traffic or paid infrastructure was used. A standalone 1,000,000-row recovery stage would require over 7.5 GB scratch from the measured 100k width, in addition to the free-space reserve. Large-stage acceptance remains outstanding.

| Observations | Writer rows/s | Read samples per query | Page / timeline / miss p95 ms | Peak files bytes | Peak RSS bytes | Total seconds |
| ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 10,000 | 2,773 | 102 | 43.583 / 25.717 / 7.407 | 46,886,912 | 179,576,832 | 6.58 |
| 100,000 | 3,859 | 999 | 15.255 / 16.619 / 21.637 | 457,543,680 | 231,153,664 | 37.89 |

| Restored products / listings / observations | Backup bytes | Backup ms | Restore ms | Restored reopen ms | Restored replay ms | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 / 1,000 / 10,000 | 15,556,608 | 247.52 | 237.58 | 11.66 | 7.96 | 0 |
| 1,000 / 10,000 / 100,000 | 151,838,720 | 4215.64 | 2972.48 | 3.62 | 406.25 | 0 |

Both stages had exact pre/post-restore counts, 10 members per product and 10 observations per listing. Each had one active decision per listing and correct latest links. Peak WAL samples were 4,560,872 and 5,899,872 bytes. Both restored copies passed integrity and foreign-key checks. These timings cannot establish production disk recovery objectives or a speedup relative to PC-94.
