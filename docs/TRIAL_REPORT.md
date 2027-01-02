# Seven-day collection trial

**Status is offline rehearsal only.** No host, live publication access, storage budget, restart window or collection trial is authorized by this code. A successful report validates the shape and arithmetic of operator evidence. It cannot prove that independently collected evidence is genuine.

## Before the first UTC day

1. Run the offline test in apps/server with `node --import tsx --test test/trial-report.test.ts`. The simulation covers seven dates with a one-minute simulated outage, 14 fixture requests and seven distinct storage additions. No network access, service or host setting is needed.
2. Obtain approval for one private host, one durable encrypted data root, owner-only account, each publication and its permitted retention, the request ceiling, maximum storage, start midnight, restart instant and recovery and loss budgets. Run [preflight](HOST.md), inspect disk and reconcile all independent quota and backup state. Keep saved searches and server automation disabled. Never enroll unapproved channels.
3. Freeze the worker revision, publisher policies, baseline keyed manifests and clocks. Record a pseudonymous host alias and unique UTC run window. Check that the [supervisor](../ops/host/README.md) and [coordinated backup](BACKUP_SET.md) are ready. Review the shared publication calendar before any attempt to recover missed dates. Stop if planned work cannot fit existing limits or permission changes.

## After separate private approval

Use only the approved selection from the [publication runbook](PUBLICATION_WORKER.md). Start at the recorded UTC boundary and capture the per-pass JSON privately. Monitor operating hours and storage independently of the heartbeat. Stop before exceeding the signed request and storage ceilings. Pause at the planned restart, drain, retain reservations and reopen the same roots under the same user. Record the actual restart within 15 minutes of the plan. Do not compensate for missed checks with extra requests.

At each UTC close pause and independently reopen the publisher files and clocks. Use dated unique source keys and the publisher's existing counting units. Compare sets against yesterday's baseline, preserving revisions separately. Price changes against an existing key do not count as new keys. Record removed keys for bounded windows and explicitly reconcile duplicates. Record permanent and recoverable date gaps separately using the shared calendar. Never infer a missing price from a missing publication. Keep the original evidence privately for independent review.

### Input contract

Use one private JSON file at mode 0600. The full two-level schema is in apps/server/src/host/trial-report.ts and a complete executable example is in apps/server/test/trial-report.test.ts. All clocks are integer UTC milliseconds. Use exactly seven consecutive daily entries beginning at startMs. The root requires kind (simulation or private), hostAlias, startMs, identical approved channels and grants, maxBytes, maxRequests, planned restartMs and days. The report rejects future private cutoffs.

Each day requires startMs, downtimeMs, end-of-day storageBytes, results and, on the restart day only, rebootAt. Each channel appears once per day. Include due, source, status, requests, before, reopened, additions, removed, reportedAdded, lostGaps, recoverableGaps, lastAttempt and lastVerified. Use null for unknown initial clocks. Only weekly reportedAdded may be null because installed weeks are a different unit. Sum all attempted requests, including policy and metadata. A checked day requires a verification clock tied to a request. Cached, interrupted, failed and deferred days preserve the previous verification. If a day combines attempts, preserve every pass in the private log and reconcile its aggregate against the final scheduler clocks. Hold ambiguous days for manual review.

From apps/server run `node --import tsx src/host/trial-report.ts /private/trial.json`. Exit 2 means the evidence is missing or inconsistent. Exit 0 produces a redacted report with daily checks, verification, gaps, additions, removals, reopened totals, storage and downtime. Inspect failed or deferred checks even on exit 0. The command makes no requests and never enables collection. An actual trial requires separate review of seven dated reports, all due outcomes, the restart, resource use and the independent recovery drill. Do not treat a simulation or zero growth as proof of recurring coverage.
