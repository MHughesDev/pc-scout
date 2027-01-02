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
