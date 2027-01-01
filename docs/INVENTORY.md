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
