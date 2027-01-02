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

- A persistent local database and either the server or the standalone command in explicit `PC_SCOUT_MODE=live` mode.
- `PC_SCOUT_SCHEDULED=1` in the collecting process at startup.
- Explicit consent on the individual saved search and eligible adapters. Missing credentials do not trigger a substitute source. A retailer whose grant has expired or disappeared stays in the saved scope but makes no requests. Its checkpoint records a disabled source, while other eligible sources keep running. To restore it, supply a valid grant and restart. New or edited schedules still require an installed route for each selected retailer.

Keep the worker off while reviewing restored databases. A backup contains opt-ins, names, search text, postal codes and all saved filters. Protect it as private data. Keep credentials in the adapter environment only. The application rejects unknown fields and common credential patterns but cannot recognize every secret in arbitrary search text. Use a private directory, restrict OS permissions and keep both API and web proxy on loopback.

Start with conservative limits. Set `PC_SCOUT_REQUESTS_PER_HOUR` (default 240) and `PC_SCOUT_SOURCE_PER_HOUR` (default 30) to integers from 1 to 10,000. Use the same values for all workers on one file. Each check counts reservations across all those workers in the trailing hour, globally and by provider ID. These limits apply to scheduled collection. Interactive searches and the existing exchange-rate refresh are separate. Provider rate limiting, eligibility, robots checks and circuit breakers still apply. A configured free tier is not proof of permission or of remaining quota.

## Due order and source priorities

Saved intervals remain the earliest permitted start times. Priorities reorder eligible searches and their due provider checkpoints. They cannot wake a search early, lift a quota, shorten a retry or change provider scope. Each wire attempt still needs a shared reservation.

1. Queries waiting 15 minutes or more take priority. A reservation deferral preserves its original wait across windows, allowing quieter searches to compete when capacity returns.
2. Otherwise, an auction closing within an hour gets priority, nearest first. Only exact future deadlines from matched, measured reads qualify. Removed or unavailable offers cannot establish a deadline.
3. A newly observed comparable change in asking price, current bid, buy-now price or explicit stock state earns priority for up to a day. A subsequent complete unchanged read clears that boost. The first observation cannot establish a change.
4. Expired provider freshness targets come next, ordered by overdue time up to an hour. Configure `PC_SCOUT_FRESHNESS_MINUTES` as described in [lifecycle settings](LIFECYCLE.md). Each target comes from the policy active when the provider was measured. Other work proceeds by due time, then local identifier.

For eligible jobs the worker now charges the first scheduled request in the lease transaction. A stalled winner keeps that slot. The ticket is single-use, bound to the local job and rechecked against current permission, cooldown and lease before dispatch. Its trailing hour extends from actual dispatch. A crash, revocation, cancellation, locally refused policy or stricter upstream budget can strand a charged slot. This conservatively reduces throughput. Each additional attempt needs another reservation. Independent host and grant limits at the wire boundary still apply. The award does not guarantee network access or completion by an auction deadline.

### Two-process rehearsal

From `apps/server`, run `node --import tsx bench/workers.mjs 128 --legacy` and repeat without `--legacy`. This compares the split and atomic paths using nine hourly waves with a snapshot reader. The test runs in a private disposable ledger, makes no network requests and uses generated auction evidence. On January 1, 2027, Node 24.24.0 and a shared Linux tmpfs, both runs granted all 16 urgent jobs in wave one. Contention alone does not reliably provoke the race. In `test/claim-budget.test.ts` a deliberately stalled winner lost the only slot in the split path and kept it in the atomic path. A separate cooldown and revocation case left one charged reservation unused.

| 128 schedules | Split | Atomic |
| --- | ---: | ---: |
| Claim latency p95, ms | 21.231 | 11.986 |
| Claim lock p95 / max, ms | 14.042 / 189.699 | 9.429 / 103.391 |
| First wait p50 / p95 / maximum, waves | 3 / 7 / 7 | 3 / 7 / 7 |
| Ordinary jobs served by wave eight | 112 | 112 |
| Deferrals / abandoned wave slots | 1,008 / 0 | 1,008 / 0 |
| Unique observations reopened | 273 | 273 |

Lock timings bracket successful BEGIN IMMEDIATE through COMMIT for claims, including contested polls that find no work. Claim latency also includes contention and retries. The 32-schedule run showed higher p95 lock time for atomic claims (33.610 ms versus 13.343 ms). These noisy single-run timings support no throughput guarantee. Both sizes passed integrity, foreign-key and distinct run checks. Do not resume an older worker concurrently with this version. Drain workers and preserve the current reservations before a rollback.

Priority hints belong to this schedule and provider. They contain timestamps only. A paused or replaced schedule loses the hints. Network failure, a cache hit and a partial response cannot establish new evidence. A missed window cannot reconstruct prices that the application never observed.

Refresh **Saved searches & alerts** to inspect the counts across all local workers. The CLI reports the same snapshot under `schedules`. `due` means eligible for a claim, `leased` means held by a worker, `waiting` means awaiting the next ordinary interval, and `delayed` means waiting for a retry or deferred window. `pageCheckpoints` counts unexpired saved offsets, regardless of whether a worker is running. A due job can still be deferred when it checks shared request limits.

### Optional Best Buy page continuation

Best Buy requires an approved developer key, a current [retailer route grant](SOURCE_VERIFICATION.md) and additional rights for comparison and historical retention. A standard developer key alone is insufficient. No live Best Buy evidence was obtained in this release. The tests use mocked API responses in temporary databases.

For authorized schedules only, set `PC_SCOUT_BESTBUY_BACKFILL=1` on every worker to rotate through the existing five-page window in SKU order. The default starts at page one. This can increase coverage for searches whose per-source limit or wire budget repeatedly stops at earlier pages. Earlier results will be revisited less often. Interactive searches are unchanged.

- A continuation requires a confirmed current page and total page count. Only complete leading pages advance the offset. The next scheduled window can revisit the first incompletely consumed page. Source data can move between reads, so this cannot prove exhaustiveness.
- The checkpoint commits with the retained observations and never stores an API key or URL. Cached attempts and malformed pages cannot advance it. Resumed slices remain partial even on the last page and cannot verify current stock.
- Page five or the final page resets the next pass to page one. An offset older than 24 hours is ignored. Pausing, replacing filters, changing the interval or deleting a schedule clears its offset.

## Collect without the web server

Use the server once to create or upgrade Inventory, review restored schedules and explicitly enable the searches you want. Leave the server worker off if you only want the operating system to run collection. The dialog's worker indicator describes the server process only.

From the repository root, after installing dependencies, try one limited pass. **This makes live requests** for any eligible search already due in that file. Review all enabled searches first.

```sh
PC_SCOUT_MODE=live PC_SCOUT_SCHEDULED=1 \
  pnpm --filter @pc-scout/server --silent collect --run \
  --db="$HOME/.pc-scout/inventory.sqlite" --max-jobs=1 --max-seconds=75
```

- `--run` and `--db=<absolute path>` are mandatory. There is no environment or home-directory fallback. Select an existing, current-schema local Inventory file. Missing paths, symbolic links to files, multiple hard links and UNC paths are refused. Keep the database and sidecars in a trusted private directory. On POSIX the file and directory must belong to this user and neither can be group- or world-writable. Restrict access to the owner on the directory (0700) or file (0600). On Windows restrict access with the local account's ACL.
- `--max-jobs` defaults to 20 and accepts 1–100 claims. One claim covers one saved search and one source. It can result in multiple requests, a deferral or no network access. `--max-seconds` defaults to 120 and accepts 1–600. The deadline requests cancellation and waits for cleanup. SIGINT and SIGTERM do the same. The command exits when no work is available, without sleeping for the next interval.
- The command starts no server and downloads no background exchange rates. It reads eligible dated quotes already in the database. Run the live server periodically if you need fresh conversions. Original listing prices remain in source currency.
- Standard output is one JSON object. `claimed` includes interrupted work. `work` counts only this invocation's reservations, deferrals, checkpoint outcomes and committed observations. `empty` counts completed sources with no new observations. `rejected` counts storage rejections. See the collection quality report for extraction errors and matched listings. `schedules` shows counts across all processes at exit. `due` excludes current leases. Inspect `invalid`, `retrying`, `failed`, `partial` and `deferred` in particular. A malformed schedule or invalid checkpoint is disabled. The same claim continues to the next eligible search without spending a job slot or sending requests for disabled work.
- Exit 0 means the pass ended idle or reached its job limit. Review the counters even on success. Exit 1 indicates interruption, deadline or an execution error. Exit 2 means the arguments, opt-ins, request limits or database preflight failed. Error codes omit database paths, search terms and credentials.

### Operating system scheduling

Use the same account, checkout and request limits for every pass. For example, a user crontab can run this every five minutes after replacing the two installation paths. Use a private log with rotation if retaining reports.

```cron
*/5 * * * * cd /absolute/path/pc-scout/apps/server && PC_SCOUT_MODE=live PC_SCOUT_SCHEDULED=1 /absolute/path/node --import tsx src/saved/collect-cli.ts --run --db="$HOME/.pc-scout/inventory.sqlite" --max-jobs=10 --max-seconds=120
```

For Windows Task Scheduler, run the installed Node executable from the repository's `apps/server` working directory. Supply the arguments beginning with `--import tsx` above, using the full local database path, and set both opt-ins in the task's environment. Choose **Do not start a new instance** if the task is already running. Provide any authorized adapter settings through the environment. Keep credentials out of command lines, crontabs and logs. Disable the OS task before restoring a backup. Pause individual searches in the app to revoke consent independently.

### Controlled rehearsal

On January 1, 2027, 18:26:39–18:26:43 UTC, one standalone invocation ran the [BidProwl PowerEdge R815 query](BIDPROWL.md) on an empty temporary Inventory file with one enabled daily schedule, a 30-second search budget, one-job limit, 40-second command deadline and both hourly caps set to one. One uncached request returned one row. One matched bid observation was read back from history after reopening. The quality report counted one network match, no partial pages and no rejections. An immediate second invocation claimed zero jobs and made zero reservations. This repeated a prior query and does not establish additional unique lots or continued availability. The temporary database was removed. No recurring OS task was installed.

## Execution and recovery

The first window is due within 30 seconds of enabling, plus idle polling of up to five seconds. The server processes one source at a time per worker, with the engine's bounded deadline per source (at most 60 seconds). Multiple processes can share a local WAL database. Do not put the SQLite file on a network share.

- The indexed queue leases one search for 90 seconds under a fresh token. Another worker cannot claim that search until release or expiry. Each selected provider gets a stable run ID for the window. A worker checks ownership before each request and again in the transaction that writes results and advances the checkpoint.
- If SQLite reports a busy writer before a claim, reservation, deferral or finish transaction starts, the scheduled worker retries acquisition up to three times with 15, 45 and 125 ms pauses. Each attempt also has the usual one-second SQLite busy timeout. The retry never resends a provider request, extends a lease or changes the response timestamp. A later error inside the transaction or at commit is never replayed by this mechanism. Continued contention can still interrupt collection.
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
| `GET /api/saved-searches?limit=50&offset=0` | Newest first, 1–100 per page, up to 1,000 saved searches. Returns items, total, workerEnabled and aggregate schedules. |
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

A synthetic scheduling rehearsal used an isolated in-memory database with 1,000 enabled, immediately due single-provider searches, no prior measurements and no network activity. Fifty calls to `queue.claim`, releasing each lease between calls, took 7.15 ms median, 17.54 ms P95 and 83.46 ms maximum on this shared test host (nearest ranks). These timings cover local scheduling only. No synthetic products, listings or prices entered coverage measurements.

Run `pnpm verify` with Node 22.13+ and the repository-pinned pnpm. The suite uses temporary SQLite files, controlled clocks, mocked HTTP and generated examples. It exercises the real search engine and inventory path without contacting a seller. It does not establish live source coverage.
