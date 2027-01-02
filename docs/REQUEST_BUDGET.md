# Cross-channel request budgets

Set up one optional, independent quota authority on the same private local disk for every collecting process. This is additional accounting. Scheduled rolling limits, approved routes and purposes, provider pacing, publisher day reservations, lease fencing and per-call limits still apply. A quota rule grants no access. A missing setting preserves independent legacy operation and supplies **no** cross-channel protection. Mixing enrolled and unenrolled processes cannot enforce a shared limit.

With all workers stopped, review all outstanding request charges and publisher pauses. Only enroll after outstanding budgets and cooldowns are reconciled. Prepare an explicit JSON policy like the following synthetic example. Choose local nonsecret grant labels and use the same label wherever an account or publisher shares quota. Each positive integer cap, up to 10,000, applies independently to every key in that dimension over a trailing hour.

```json
{
  "limits": {"global": 120, "provider": 10, "host": 20, "grant": 10},
  "routes": [
    {"provider": "example", "host": "api.example", "grant": "demo", "channels": ["interactive", "scheduled"]},
    {"provider": "weekly", "host": "raw.example", "grant": "demo", "channels": ["publication"]}
  ]
}
```

Run from `apps/server` in an already private directory environment. Set the same absolute `PC_SCOUT_BUDGET_DB` for every CLI, server and worker including manual check tools. Restrict access to the operating account. Use owner-only POSIX permissions or Windows ACLs and exclude this authority from archive and inventory restore paths.

```sh
export PC_SCOUT_BUDGET_DB=/private/authority/requests.sqlite
node --import tsx src/saved/request-budget.ts --initialize /private/policy.json
node --import tsx src/saved/request-budget.ts --report
```

Initialization requires an unused path and makes zero requests. The report exposes cumulative counts only. Use provider registry IDs for searches, probes and trials (interactive) and saved jobs (scheduled). Include every required host, including policy and credential endpoints. Publications use catalog, histories, storage, identifiers, weekly and fx. Give sibling channels the same grant label if they share quota. Unknown routes, missing enrolled stores, clock rollback or accounting errors stop dispatch. Keep all stores on a trusted local filesystem. Never restore, remove or create a replacement authority to reset capacity.

Each real adapter call passes through the final transport after cache lookup, once per wire attempt. The shared reservation precedes dispatch. A canceled reservation spends its slot. Request counts track transport invocation, which cannot prove a byte reached the publisher. A prior channel reservation may also remain spent if a stricter shared rule refuses the request. One overlapping provider, host or grant can have one unresolved dispatch at a time until response headers arrive. The response path stores Retry-After and the longer applicable reset before body processing. A pending dispatch whose headers could not be accounted for remains fenced, including after restart. Stop affected workers and reconcile with the publisher and the current authority before resuming. There is no automatic reset or remote coordination.

Subtract **dispatched** from **reserved** for reservations without dispatch and **finished** from **dispatched** for unsettled attempts. Route denials and per-dimension deferrals are separate. Multiple dimensions can defer the same attempt. Results contain no URLs, query terms, credentials or grant names. An unavailable authority cannot count its own outage.

## Offline evidence

Run `node --import tsx --test test/request-budget.test.ts`. Two processes raced an interactive and a scheduled request against one shared grant slot. Exactly one dispatched. A generated policy check, credential request, first page and retried detail consumed five slots, with zero further charges for one local listing and one policy cache hit. A second provider was blocked after an abandoned reservation. A 60-second response pause and a longer reset blocked a sibling publication grant across reopen through the later boundary. No merchant calls, deployment, live permissions or inventory observations were involved.
