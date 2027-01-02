# Local inventory

Run the Fastify server on Node 22.13+ with `pnpm dev`. The default path is `~/.pc-scout/inventory.sqlite` for the account running the server. Override it with an absolute `PC_SCOUT_DB` path or use `:memory:` for ephemeral tests. All modes can read an existing inventory. Only searches started in explicit live mode can append observations from registered network adapters. A fresh install has no real observations.

Open **Inventory** in the web app to filter previously collected offers by title, provider ID, category, condition and time. Expand **Price history** to inspect original amounts, shipping, current bids and known deadlines. The [lifecycle labels](LIFECYCLE.md) describe the evidence available when an offer was observed and whether that evidence is still fresh. Opening Inventory never starts a live search.

## Collection semantics

Every completed live search records its ID and provider outcomes. A failed search can still store batches already received. The server records provider-scoped external IDs and one snapshot per offer per run, before user-specific filtering and grouping. This preserves other usable offers for later investigation. A repeated page counts once. An older delivery can extend history but cannot replace a more recent price. A provider timeout, an empty search or absence from the current page says nothing about whether a previous offer sold.

`observedMs` is the time the app normalized an offer. Since PC-28, a provider attempt that reuses any listing response can display search results but cannot add observations, advance last-seen times or replace a newer price. A cached access policy does not count as a listing response. Older history can include cached prices and is preserved unchanged. Consecutive observations may share a price even after separate requests. Unknown shipping stays unknown. Delivered amounts exclude tax and fees and are omitted without comparable shipping evidence. Published titles and selected hardware fields are retained. The [saved search](SCHEDULED.md) tables contain deliberately saved filters, including any search terms and location filters. The observation ledger omits the user's query, raw response, description, seller name and error text. Only a small set of public item selectors is retained on URLs.

The search stream carries a terminal `inventory` status for live runs. Check `/api/health` for `inventory.writeFailures` if a write rolls back. Storage errors do not discard the live results. An inaccessible path or unsupported newer schema prevents startup rather than silently using a fresh database.

## Read API

Start with `GET /api/collection/summary`. Use `GET /api/collection/runs` for the last ten live runs and counts per source. The counts start at normalized provider output. A rejection here means a normalized row could not be safely stored. No estimate of total marketplace inventory is implied.

- `GET /api/inventory?kind=part&category=memory&q=DDR5&limit=20` lists the latest observation of each offer, newest first.
- `GET /api/inventory/42/history?limit=20` returns successive observations of local offer 42, newest first.
- Both support `q` (literal title substring), `provider`, `kind`, `category`, `condition`, `format`, `since` and `until` (inclusive epoch milliseconds). Pass the returned `next` as `before` without changing filters to read the next page. Page size is 1–100, default 30. Refresh from the beginning when the inventory changes.

The [source quality report](COVERAGE.md) is available at `GET /api/collection/quality?days=7`. Its extraction and normalization counts start earlier than the storage outcomes in the runs endpoint. Schema version 4 adds the measurements without fabricating counts for earlier searches.

## Observation times

Expand **Price history** for the last retained verification and change times. The same measurements are available at `GET /api/inventory/42/timeline?observationId=123` for the latest observation of offer 42. An unknown offer returns 404 and a changed selection returns 409. Refresh inventory before retrying.

| Field | Evidence in epoch milliseconds |
| --- | --- |
| `publishedMs` | Source posting time on the selected observation, if supplied and no later than capture. |
| `capturedMs` | Latest saved capture. This can be from an incomplete attempt. |
| `lastVerifiedMs` | Latest complete, measured, uncached, consistent read that passed the configured time checks at run completion. |
| `lastStockSignalMs` | Latest such read with a definite available, unavailable or removed state. This can precede the last verified read. |
| `availabilityChangedMs` | Newer timestamp of the last difference between confirmed stock states. Missing stock information cannot establish a change. |
| `priceChangedMs.ask`, `.bid`, `.buy_now` | Latest observed difference within the same currency and price type. Opening prices and zero-bid amounts cannot establish a bid change. |

A null time indicates insufficient evidence. The first observation establishes a baseline. Repeated identical values advance verification alone. Changes reflect when a difference was observed, which can be later than the actual change. Current availability still requires a fresh lifecycle check against the current time.

These times use a bounded, indexed scan of one offer on demand. They follow capture order, including late arrivals, and reflect the observations retained after any explicit compaction. `considered` counts comparable records examined and `verified` counts those with successful read evidence. `boundary` indicates a stop at a changed identity, listing terms or variant (`new_series`), ambiguous timestamp (`time_tie`) or 2,048 records (`history_limit`). Older records remain available through history pagination. No additional observations or replay timestamps are written.

## Operation and recovery

Use a private local folder with space for SQLite's WAL and shared memory files. This is a single-user server with no user accounts. Keep both the API and the Vite proxy on loopback. Do not expose the inventory to an untrusted network. The server refuses non-loopback binds. Use a separate instance, private data directory and distinct `PC_SCOUT_ACCESS_TOKEN` per user on a shared workstation. See [access controls, limits and recovery](SCALE.md#operating-limits-and-isolation).

Retention defaults to keeping all observations. Use the [offline maintenance guide](MAINTENANCE.md) for verified snapshots, restore rehearsal, bounded history compaction and removal of individual offers. Back up before upgrading an existing database. Schema version 5 adds maintenance indexes and protects numeric IDs against reuse. Older server code cannot open the newer schema.

## Consistent pagination

Start a traversal with `GET /api/inventory?consistent=1&provider=shop&limit=30` or `GET /api/inventory/42/history?consistent=1&limit=30`. Repeat the same filters and pass the returned opaque `next` as `before` until `next` is null. A versioned token automatically keeps strict mode enabled. The page size may change. The title filter uses literal substring matching with SQLite lowercasing. Percent and underscore have no wildcard meaning. Equal timestamps sort by descending offer ID or, in history, descending observation ID.

Each strict request pins a SQLite read snapshot only for that page. The token binds the page key, issuing ledger, endpoint, offer ID, filters, local changes and other-connection data version. It contains no search text or stored rows. The server rechecks age on each read. A changed database, restart, another ledger instance, modified filter or invalid signature returns HTTP 409 with `restart: true`. Discard accumulated pages and start again. Even an unrelated write can invalidate the token. This is a conservative consistency check. It keeps no server-side traversal cache and does not hold a WAL reader between requests. Malformed parameters still return 400. Inventory and history responses carry `Cache-Control: no-store`.

Without `consistent=1`, legacy pages keep their numeric timestamp and ID cursor. They may change during traversal. Refresh them from the first page after edits. Do not combine a legacy continuation with strict mode. To revert the feature, stop requesting strict pages, discard outstanding tokens and use the existing numeric pages. No schema change is required.

### PC-145 index comparison

Run `node --import tsx bench/pagination.mjs` from `apps/server`. Four isolated 5,000-offer files use tied timestamps, a sparse literal match every 101st title and a deep keyset starting after ID 501. Candidate files extend the provider/time/ID index with lowercase title. A representative provider cursor returned `SEARCH offers USING INDEX offers_source_seen (provider=? AND last_ms<?)` with both indexes. The Node driver does not expose actual rows visited. Each probe warms once, then reports nearest-rank median / p95 milliseconds over 21 requests excluding serialization.

| Index in run order | Seed ms | Miss | Sparse | Deep | Strict page 2 | Closed bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Existing | 5703 | 0.644 / 0.958 | 2.473 / 7.296 | 2.277 / 5.892 | 1.825 / 13.618 | 10530816 |
| Candidate | 3098 | 0.495 / 5.602 | 2.228 / 44.671 | 3.356 / 15.630 | 1.525 / 17.935 | 10698752 |
| Candidate | 6086 | 1.106 / 5.148 | 5.478 / 17.230 | 2.182 / 12.176 | 2.043 / 14.355 | 10698752 |
| Existing | 3388 | 0.642 / 0.829 | 2.059 / 5.651 | 1.589 / 8.556 | 1.032 / 1.382 | 10530816 |

Linux x64, Node 24.24.0, memory-backed scratch and concurrent CPU load. The response sizes in probe order were 24, 44,104, 43,688 and 43,951 bytes. The extra index width cost 167,936 bytes. Seed timing varied too much to establish a write improvement. The sparse median gain did not repeat and tail latency regressed. Keep the existing indexes. Remeasure on the intended filesystem before revisiting this decision.
