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
