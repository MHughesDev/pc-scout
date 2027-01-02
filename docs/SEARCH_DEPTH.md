# Reaching matches beyond the initial stream

Open a completed search. The source summary separates eligible and skipped sources, attempted sources, timed out attempts including work that never started, other partial responses, measured adapter cutoffs and missing counters. The number of unread rows is unknown. Distinct normalized offers minus final exclusions and merged source offers gives the ranked population. Related offers and merchant comparisons on cards are local to the displayed page.

The initial results.snapshot still observes the global stream limit. The server can freeze the entire reconciled order for the initiating session. Stable comparators use the scoped listing ID to break ties. Groups and their ranked primary stay intact. Changing between grid and list or expanding offers does not rerank results. Keep a variant records a single exact source ID and page for this search only. Form edits take effect on submission. A new search drops selections and aborts outstanding page reads. An unavailable page leaves the last loaded page labeled. Frozen stock and auction signals may expire.

The existing stream cookie also scopes GET /api/search/:id/stream/pages/:index. Use the opaque X-Scout-Snapshot header from the completed depth metadata. No query parameters, reruns, provider calls or ledger writes. Pages are zero-based and contain up to 50 ranked rows. The additional cache is limited to 4 MiB per page and 32 MiB per search, charged against the shared replay budget. Excessive sets fall back to the labeled original stream. Sessions expire after ten minutes or earlier on eviction or shutdown.

## Offline verification

Run the search-results engine tests and server search-store, frozen-pages and private-boundary tests. The synthetic store test recovered all 2,503 unique IDs across 51 pages exactly once. One local run decoded the first page in 3.301 ms and the last in 0.065 ms. These timings exclude HTTP, rendering and provider work. A separate generated single-source Chromium run at widths 390 and 1,380 attempted one eligible source, omitted none, normalized 353, filtered zero, merged zero, streamed 300 and made all 353 available across eight pages of 50 or fewer. Selecting a variant, jumping to the last three, and returning made no additional provider request. No market completeness or live source claims follow.

Revert the route, optional engine sink and UI together. There is no persistent format change.
