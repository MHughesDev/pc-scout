# Single-authority fault trial

This offline model isolates one synthetic quota window. One coordinator owns permissions, a monotone clock, leases, fencing generations, request slots and a durable result outbox in one SQLite database. Clients own no database connections. The coordinator grants an exclusive 90-second lease and charges a slot in one transaction. Dispatch checks the current generation, grant and expiry again. An abandoned or revoked lease never refunds capacity. No work proceeds without the authority.

Only a dispatched current generation can commit the unique outbox key for a source window. A retry of an identical accepted result can recover an acknowledgment without appending anything. A different payload with the same key and generation is a conflict. One projector consumes the immutable outbox and uses the stable window ID for the ledger run. The acknowledgment follows the ledger commit. Retrying a lost acknowledgment is safe because the ledger deduplicates run IDs. No authority is transferred and there is no shared network volume.

## Reproduce without network

From `apps/server`, run `node --import tsx bench/coordination/trial.mjs` with no archive witness configured. The command accepts no host, ledger path or remote endpoint. It runs the same 64 synthetic jobs first through two logical clients and then through two local worker threads. Threads compute a generated price only. The coordinator serializes the injected event order and owns the only ledger writer. Both databases live under a fresh temporary directory. Each trial requires 128 MiB available on the scratch volume, performs at most 72 lease awards and uses a ten-second response deadline per thread operation. No adapter, network service, persistent watcher or provider is involved.

Measured on January 1, 2027, Linux x64, Node 24.24.0, shared tmpfs. This compares correctness across controlled topologies. Wall-clock durations exclude startup and workspace cleanup. Recovery lag uses the injected clock from outbox acceptance to acknowledgment, including the delayed batch drain. It provides no real recovery objective.

| Measurement | Logical clients | Local threads |
| --- | ---: | ---: |
| Capacity used / available | 72 / 72 | 72 / 72 |
| Stale results rejected | 16 | 16 |
| Refused operations during authority loss | 24 | 24 |
| Grants revoked before dispatch or acceptance | 16 | 16 |
| Lost acknowledgments | 16 | 16 |
| Duplicate result submissions / duplicate ledger deliveries | 8 / 8 | 8 / 8 |
| Accepted windows / unique observations after reopen | 48 / 48 | 48 / 48 |
| Maximum modeled recovery lag, ms | 729,640 | 729,640 |
| Wall time, ms | 1,473 | 1,011 |

Every surviving price matched its unique synthetic run ID. Integrity and foreign keys passed on both stores. Eight late claims expired after 90 simulated seconds. Their successors spent fresh slots. Twenty-four operations failed closed during authority loss. Eight notifications of a successful ledger write were lost, so the test reopened the production ledger writer and redelivered. No additional observation was appended. These measurements do not enter inventory health or establish remote reliability.

## Decision and separately authorized host trial

**Two-host acceptance remains pending.** The [queue decision](../../../../docs/WORKER_CAPACITY.md) keeps one local writer. An injected stall alone cannot justify a service. Reconsider before adding a remote client or after three normal windows at 1 s p95 claim latency or 75 s p95 claim-to-commit latency. The harness supplies no remote transport.

1. Obtain approval for the two named private hosts, isolated scratch and bounded network, compute, retention, duration and recovery budgets. Record the build, OS, node versions and storage class. Use synthetic jobs only. Keep all real credentials, live ledgers, publisher accounts and merchant endpoints out of both environments.
2. Review a private authenticated request transport for the authority interface before any network experiment. Keep SQLite local to the authority. One process owns all claims, consent, quota and outbox transitions. The peer receives only its own synthetic tickets. Only one projector may append to the isolated ledger. Disable fallback authorities.
3. Repeat the fixed window schedule and inject loss of connectivity before claim, before dispatch, after dispatch and after successful commit. Revoke grants and deliver expired answers. Record attempts, acknowledgments, stable run IDs, rows per window, elapsed drain lag and p95 latencies by topology. During a partition require zero new remote dispatches. Compare independently reopened rows, prices and quota totals with the synthetic oracle.
4. Stop on stale acceptance, duplicate committed windows, quota overruns, authority ambiguity or lost committed results. Freeze dispatch, drain or preserve the outbox, isolate both stores and reconcile outstanding accepted writes and spent quota. Return to a single local coordinator only after reconciliation. Publish a separate dated result with real failure timing. Do not infer host approval or success from local tests.
