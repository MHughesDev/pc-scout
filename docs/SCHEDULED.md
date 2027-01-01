# Saved searches and scheduled collection

The server stores saved filters in the same private SQLite file as Inventory. The browser can close while the server continues to work. This feature is for one trusted user on loopback. No account, hosted queue or external scheduler is required.

## Save a search

1. Set the search filters. For example, choose Parts, Memory, DDR5 and two modules.
2. Open **Saved searches & alerts**, give the search a name and select 1–20 free adapters you have permission to use. Review their terms, regional scope and credential requirements first.
3. Pick an interval of 15–10,080 whole minutes. The default in the dialog is hourly. Leave the consent box clear to save filters only.
4. Use **Copy filters** to load supported filters into the ordinary form. This does not run anything. A subsequent manual search has its normal source selection. The schedule uses only its explicit source list.

**Edit schedule** changes the name, interval and opt-in. To change the actual filters or providers, save a revised search or use the API. **Pause** stops collection. **Delete** also removes the saved filters and checkpoints. Existing inventory, quality records, request accounting and earlier backups are independent. Use the [maintenance guide](MAINTENANCE.md) for inventory deletion and verified backups.

To opt into the [local alert inbox](ALERTS.md), expand **Alert rules** on a saved search. This setting remains independent of collection permission.

## Enable the worker

Collection requires all of the following.

- A persistent local database and a running server in explicit `PC_SCOUT_MODE=live` mode.
- `PC_SCOUT_SCHEDULED=1` in that server's environment at startup.
- Explicit consent on the individual saved search and eligible adapters. Missing credentials do not trigger a substitute source. A retailer whose grant has expired or disappeared stays in the saved scope but makes no requests. Its checkpoint records a disabled source, while other eligible sources keep running. To restore it, supply a valid grant and restart. New or edited schedules still require an installed route for each selected retailer.

Keep the worker off while reviewing restored databases. A backup contains opt-ins, names, search text, postal codes and all saved filters. Protect it as private data. Keep credentials in the adapter environment only. The application rejects unknown fields and common credential patterns but cannot recognize every secret in arbitrary search text. Use a private directory, restrict OS permissions and keep both API and web proxy on loopback.

Start with conservative limits. Set `PC_SCOUT_REQUESTS_PER_HOUR` (default 240) and `PC_SCOUT_SOURCE_PER_HOUR` (default 30) to integers from 1 to 10,000. Use the same values for all workers on one file. Each check counts reservations across all those workers in the trailing hour, globally and by provider ID. These limits apply to scheduled collection. Interactive searches and the existing exchange-rate refresh are separate. Provider rate limiting, eligibility, robots checks and circuit breakers still apply. A configured free tier is not proof of permission or of remaining quota.

## Execution and recovery

The first window is due within 30 seconds of enabling, plus idle polling of up to five seconds. The server processes one source at a time per worker, with the engine's bounded deadline per source (at most 60 seconds). Multiple processes can share a local WAL database. Do not put the SQLite file on a network share.

- The indexed queue leases one search for 90 seconds under a fresh token. Another worker cannot claim that search until release or expiry. Each selected provider gets a stable run ID for the window. A worker checks ownership before each request and again in the transaction that writes results and advances the checkpoint.
- Successful provider checkpoints survive restart. A crash before commit may cause another HTTP request after lease expiry. Reservations survive crashes. A repeated run ID cannot append another price. The existing ledger deduplicates provider listing IDs within a run, retains original prices before presentation filters, and stores a new price point for a new window.
- Missed intervals coalesce into one catch-up window. A new window ordinarily starts one interval after the previous start. If processing crosses a full interval, the next is due one interval after completion. A long outage never produces a backlog of past searches.
- A scheduled fetch bypasses the listing cache. Each outgoing attempt, including retries, pages, robots and token issuance, reserves budget before sending. Redirects are refused. Interactive and scheduled feed checks refuse unavailable access policies except when the server reports no policy (404 or 410). Approved storefronts require a readable policy. The checks apply wildcard and named disallows to each requested path, refuse unsupported crawl delays and limit policy responses to 512 KiB. Cached rules last 15 minutes. Their reuse consumes no wire budget and does not make a fresh listing appear cached. A 429 or 503 with a positive Retry-After persists a provider cooldown. Exhausted budgets defer work until capacity can return. If a delay reaches the next scheduled window, the affected source sits out the remainder of this window. Healthy sources keep their cadence. The next window rechecks shared limits and cooldowns.
- Empty transient failures get at most three worker attempts per source and window, with 30- and 60-second delays plus up to 30 seconds of jitter and any longer cooldown. Transport retries also consume budget. Partial results with rows are retained once. Further collection waits for the next window. An empty response, failure or missing hit cannot establish that an offer sold.
- Pause, deletion and schedule replacement revoke the lease. A name-only edit preserves it. A clean shutdown aborts pending work and releases the lease. If shutdown interrupts a request, its reservation remains consumed. Unsupported restored filters and inconsistent source checkpoints are disabled without expanding the search.

Refresh the dialog to see last completion, next due time and status. Look in **Inventory** for prices, `GET /api/collection/runs` for provider outcomes and `GET /api/collection/quality` for usable coverage. A completed window can have zero matching rows. A failed source may coexist with successful ones in a partial window.

## Local API

Send `x-pc-scout: local` on all requests and `Content-Type: application/json` for JSON bodies. The server checks the peer, host and any browser origin, and sends no-store responses. This is a local-only guard, not authentication for remote use.

| Method and path | Behavior |
| --- | --- |
| `GET /api/saved-searches?limit=50&offset=0` | Newest first, 1–100 per page, up to 1,000 saved searches. Returns items, total and workerEnabled. |
| `POST /api/saved-searches` | Create using the body below. Returns the record with ID and revision. |
| `PUT /api/saved-searches/:id` | Replace with the same shape plus the current numeric revision. |
| `POST /api/saved-searches/:id/pause?revision=1` | Revoke collection even if a provider has been withdrawn. No body. |
| `DELETE /api/saved-searches/:id?revision=1` | Revoke and delete. No body. |

```json
{
  "name": "DDR5 desktop kit",
  "intervalMinutes": 60,
  "enabled": false,
  "query": {
    "mode": "part",
    "category": "memory",
    "q": "DDR5",
    "moduleCount": 2,
    "memoryTotalMinGB": 32,
    "memoryTotalMaxGB": 32,
    "includeProviders": ["ebay-us"]
  }
}
```

The server validates format 1 filters against the search model and installed adapter definitions. Conflicting source selectors are rejected. Duplicate enabled filters (including reordered sets) and stale edits return HTTP 409. Invalid payloads return 400. Back up before upgrading. Schema version 6 adds saved searches, provider checkpoints, request reservations and cooldowns. The CLI checks the current migration count.

## Offline verification

Run `pnpm verify` with Node 22.13+ and the repository-pinned pnpm. The suite uses temporary SQLite files, controlled clocks, mocked HTTP and generated examples. It exercises the real search engine and inventory path without contacting a seller. It does not establish live source coverage.
