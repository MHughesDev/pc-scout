# Interpreting a search run

`search.completed.stats.coverage` describes the run. These counts describe different things.

| Field | Definition |
| --- | --- |
| registered | Catalog entries, including disabled sources, regions and cities. |
| eligible | Sources supporting this query and selected mode before any explicit cap. |
| skipped | Entries outside the plan. Reasons include missing credentials, disabled or demo-only adapters, query scope, eligibility errors and provider limits. |
| attempted | Planned providers whose worker started before cancellation or the shared deadline. |
| providersWithOffers | Distinct provider IDs with at least one candidate offer. A successful empty response does not count. |
| usableOffers | Distinct provider-scoped listing IDs before display filters, excluding withdrawn, sold-out, ended and wanted listings. A candidate can still lack a positive stock signal. In fixture mode this is generated inventory. |
| liveOfferHosts | Distinct hostnames in candidate URLs in live mode only, including cached responses. This does not count HTTP requests, unique companies or hosts contacted. |

The web interface shows this breakdown after a search. The progress rail counts matching offers before duplicate groups or a display cutoff. The results list counts the visible rows. In the event protocol each provider batch carries unfiltered observations and preview IDs. One `results.snapshot` replaces those previews, even for zero matches.

## Per-provider facts

- `pages` counts successful page reads reported by the adapter. Legacy single-response providers default to one successful response.
- `rawReceived` counts candidate rows entering normalization after adapter-specific extraction, page overlap removal where supported and the per-provider cap. It cannot measure records already discarded inside an adapter.
- `rejected` counts records dropped by URL and ID checks or normalization. A provider with no instrumentation leaves these optional counters absent.
- `fetched` at completion counts normalized rows. `postFiltered` counts unique normalized offers rejected by display filters. `kept` counts unique matches.
- `truncated` signals known missing pages or rows, including a partial adapter response. Its absence is never proof that the source published a complete inventory.
- `timeout` can include an adapter that was still queued. See the attempt count before interpreting failures.

## Limits and freshness

The engine schedules all eligible entries unless the caller supplies `maxProviders`. A pool of at most 16 workers shares a wall-clock deadline. Each provider gets only the remaining budget. Abort-aware providers can return completed pages, while a nonresponsive provider cannot hold the search open. The deadline applies to collection. CPU time for final filtering, grouping and serialization follows it.

Shopify uses sequential page numbers and stops at the requested record limit, the last page, repeated page identity, failure, deadline or five pages. Empty filtered pages may still have more products. eBay uses bounded offsets in its separate adapter. Other sources may return one response only. The status of a completed search cannot establish that an unobserved offer went out of stock.


## Persisted source quality

In **Inventory**, expand **Source quality** and select 1, 7 or 30 days. Opening the panel reads local observations only. `GET /api/collection/quality?days=7` returns the same data. The default is seven days. The two adjacent windows use the time a search finished, excluding the start and including the end. Last completed and last usable timestamps cover both periods. The report includes providers seen in either window.

One attempt is one instrumented provider execution, regardless of requests, retries, pages or cache hits. Demo data, queued sources that never start and older runs without counters contribute no attempts. A successful read means the provider ended in the done state. It may be partial or empty. A usable attempt persisted at least one observation, even if that offer was unavailable or outside the user's filters. This measures collection, not the likelihood of finding an in-stock bargain. A failed later page can still leave usable evidence.

Compare usable attempts divided by all measured attempts against the same fraction in the preceding period. The UI shows the change in percentage points. No attempts means there is no fraction. Changing the search terms or the credentials can move these rates without any change in the provider.

The **Sources** page uses a separate `networkMatches` count. Each qualifying run needs at least one saved observation and a match on a completed, reconciled request without cache hits, errors, truncation or storage rejections. A reused access policy permits a newly fetched listing page to qualify. Measurements collected before PC-28 combine policy and listing cache hits and remain conservative. Neither this count nor the stored-observation rate verifies current stock.

### Checking a provider

| Stage | How to reconcile it |
| --- | --- |
| Fetch | Requests count instrumented HTTP attempts, including retries, robots lookups and any shared eBay token request by the initiating provider. The persisted cache-hit counter covers listing responses. Provider events report any access-policy reuse separately as `policyCacheHits` for the current execution. Pages count successful adapter reads. |
| Extraction | Source rows = extraction exclusions + page duplicates + capped rows + rows entering normalization. A variant can be its own input. These are counts from accessed pages only. |
| Normalization | Rows entering normalization = rejected rows + normalized offers. Unavailable offers are a subset of the normalized total. |
| Search | Unique normalized IDs are matched or filtered. A matched offer can still be grouped or fall outside the display limit. |
| Storage | Normalized offers = observations saved + storage rejections + repeated rows. Repeated rows include duplicate IDs and valid rows held out because the provider reused listing data. A matched offer is not required for storage. |
| Diagnostics | A complete read with zero source rows and no layout failure counts as empty. Rejections and layout errors use fixed reason codes. A partial capture or an unreconciled attempt deserves inspection before drawing conclusions. |

For example, a measured run with seven source rows can contain two extraction exclusions, a duplicate page row and a capped row. That leaves three candidates. If normalization rejects one and the two survivors share an ID, the ledger records one observation and one repeat. It has no evidence of a second seller.

The **Search** coverage summary names providers that reused listing data. Cached listings can still appear in search results. Inventory excludes that provider's entire attempt, including mixed fresh and cached pages, because page-level evidence cannot identify which returned rows are fresh. Other providers in the same search can still add observations. The ledger records the attempt and the number of repeats even when no price was saved.

Only numeric counters and an allowlisted set of reasons enter the quality table. Provider error text, request arguments and response payloads are excluded. Replaying a run cannot double its counts. Each measurement commits in the same transaction as the observations. No historical measurement is inferred during a database upgrade.

## Diagnosing missing coverage in Sources

Open **Sources**, select **Configured** under **Access**, then **Latest run did not qualify** under **Activity**. A failed attempt can follow a successful one. Expand the row to compare the two timestamps, check the seven-day counts and review the suggested action. **Attempted without a match** finds sources with measured runs and no qualifying result in the sample. **No measured attempts** finds gaps where there is no evidence either way. Search eligibility, credentials, grants and the selected server mode describe the current configuration. Prior measurements survive a restart or loss of access.

**Refresh status** reads the local ledger again. It never triggers a provider call. For each provider in the registry, `GET /api/source-status` returns `activity` with a fixed outcome code, flags, counts and completion times in Unix milliseconds. An absent measurement gives `activity: null`. The endpoint omits run IDs, terms, raw errors, listing contents and request URLs.

- **Totals** cover seven rolling days. `matches` uses the same complete network evidence as Inventory's `networkMatches`. `withMatches` counts catalog entries with at least one such run in those days, including entries that have since lost access.
- **Last attempt** and **last network match** look back 30 rolling days. Both use search finish time. A provider can have zero attempts in seven days and still show an older outcome. The lower time boundary is exclusive and the server's `asOfMs` is inclusive. A run finishing in the future is ignored. Equal finish times use descending run ID for a stable display.
- **Stale** means the last qualifying run finished at least 24 hours before the report. This is a prompt to review collection cadence. It does not establish offer age, current availability or the provider's publication schedule. See [offer lifecycle](LIFECYCLE.md) for item-level freshness.
- **Read limit** is 20,000 measured provider attempts across all sources, newest first. One additional measurement detects overflow. When `limited` is true, the page warns that totals are lower bounds and earlier attempts may fall outside the sample. SQLite range-reads the runs index and looks up counters by key. This page never loads observation snapshots.
- **What counts** includes persisted, instrumented live searches and saved collection. Demo searches, historical imports, skipped providers, older uninstrumented runs, probes and single-use lookups supply no measurements. A provider that reads a local route without an HTTP attempt cannot establish a network match. A storage rollback leaves no committed attempt to inspect. Check `inventory.writeFailures` in `/api/health` for server write failures.

### Reading the outcome

| Latest result | How to interpret it |
| --- | --- |
| Network match | At least one saved observation and a filter match in the same complete network run. Cross-check the offer in Inventory. |
| Failed, timed out, rate limited or access failed | Check the provider's access requirements and respect cooldowns. Raw errors are deliberately absent, so a generic failure cannot identify a specific outage. |
| Unreadable response or inconsistent counts | Inspect layout errors and unreconciled measurements under Inventory → Source quality. |
| Cached, partial or no measured request | Evidence is insufficient for a fresh network match. A partial scan can still save observations. A mixed cached read cannot. |
| Empty read | A complete, reconciled, uncached network read saw zero source rows. A cached empty page counts as cached here. |
| Rows excluded, all unavailable or no filter match | Check the exclusion stages in Inventory and review query scope before changing any settings. |

The latest attempt has one primary reason. Separate partial and cache flags preserve overlaps, including interrupted runs with a cached page. Seven-day failed counts use the provider's terminal state, as in Source quality. An overall failed search can disqualify a provider result even when the provider finished successfully. Cache hit counts measure responses and cached run counts measure attempts. These columns can overlap and should not be added.

The offline regression suite uses generated attempts in temporary SQLite databases, including 20,001 measurements for overflow and a timeout after a match followed by restart and removal of credentials. It exercises the 24-hour, seven-day and 30-day boundaries without contacting providers.


See [Data health](DATA_HEALTH.md#durable-operational-measures) for instrumented transport outcomes, scheduled attempts, stored row rates, source-scoped sellers and daily storage. A completed provider run and a successful HTTP response have different denominators.
