# Interpreting a search run

`search.completed.stats.coverage` describes the run. These counts describe different things.

| Field | Definition |
| --- | --- |
| registered | Catalog entries, including disabled sources, regions and cities. |
| eligible | Sources supporting this query and selected mode before any explicit cap. |
| skipped | Entries outside the plan. Reasons include missing credentials, disabled or demo-only adapters, query scope, eligibility errors and provider limits. |
| attempted | Planned providers whose worker started before cancellation or the shared deadline. |
| providersWithOffers | Distinct provider IDs that returned normalized inventory. A successful empty response does not count. |
| usableOffers | Distinct provider-scoped listing IDs before display filters. In fixture mode this is generated inventory. |
| liveOfferHosts | Distinct hostnames in normalized offer URLs in live mode only. This does not count HTTP requests, unique companies or hosts contacted. |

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
