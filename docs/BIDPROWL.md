# US surplus electronics bids · acquisition suspended

**PC-50 access review, January 1, 2027.** The [terms](https://bidprowl.com/terms) and [developer page](https://bidprowl.com/developers) describe an API exception and a keyless MCP search tool for applications. The [robots policy](https://bidprowl.com/robots.txt) separately disallows `/api/` for the wildcard agent. Its explicit OpenAPI file allowance does not include the search endpoint at `/api/v1/mcp`. PC Scout treats this as unresolved for automated collection. The PC-50 review made no search request. Earlier in this session, before the access conflict was identified, the existing targeted check sent one request at 19:01:06 UTC on January 1, 2027. Two of ten rows passed the filter on a partial page. The check persisted no listings and supplies no ongoing verification.

The provider remains registered to read historical inventory and older watches. The planner, new schedules and doctor cannot initiate requests. The transport also requires a positive robots check if reactivated. No environment switch enables the source. Reassess only after the publisher resolves the path policy and authorizes the intended request volume and retention. Any future use must maintain link attribution, respect Retry-After and avoid mirroring or redistributing the underlying catalog. A free key quota does not set an anonymous budget.

## Reading earlier evidence

The price and any bid count refer to a whole lot. A positive reported USD current bid and positive bid count are both mandatory. Every result must have an active status, a future UTC close, a unique listing ID, a US state or territory, a BidProwl link and a hardware title matching the search terms. The adapter skips per-unit bids, starting asks without bids, future starts, conflicting currencies and ambiguous dates. Where present, a plausible opening bid or buy-now amount stays separate. Neither supplies the current bid.

The exact item count is shown when explicitly reported. The normalizer can also label a count inferred from the title. Neither determines stock. The listing can contain mixed equipment. Check the linked auction for the manifest, current deadline, reserve, condition, premiums, tax, pickup and shipping. Source status can lag the auctioneer. Titles alone can miss relevant items and misclassify accessories. No auctioneer page, private data, photo or contact details are fetched. No bid is placed.

## Historical measurements

The following PC-27 checks establish previous technical behavior only. They do not verify permission for recurring access or present availability. The subsequent standalone rehearsal described in [Scheduled collection](SCHEDULED.md) repeated one of these queries.

On January 1, 2027, four targeted checks of the PC-27.2 adapter ran through the real search engine, collection handler and a separate temporary SQLite ledger for each query. Each used a single uncached request and one page. The count retained equals the count matched and read back after closing and reopening each ledger. The measurements describe that sample only.

| UTC | Search | Received | Inactive or unsupported bid | Title or scope mismatch | Parse rejection | Retained | Partial | Elapsed ms |
|---|---|---:|---:|---:|---:|---:|---|---:|
| 18:13:22 | PC · PowerEdge R815 | 1 | 0 | 0 | 0 | 1 | No | 5,216 |
| 18:13:30 | PC · Optiplex | 50 | 37 | 4 | 0 | 9 | Yes | 5,540 |
| 18:13:37 | GPU · RTX | 25 | 23 | 0 | 1 | 1 | No | 3,435 |
| 18:13:45 | Memory · DDR5 | 10 | 10 | 0 | 0 | 0 | No | 3,987 |

All 11 retained observations had an attributed URL, city, current bid, bid count and deadline. Two had a lot size. None had a known condition, premium, opening bid or buy-now price. No storage rejects or accounting discrepancies occurred. Two complete reads qualified for the seven-day network match counter. The partial Optiplex read and empty DDR5 result did not. The temporary databases were removed. No raw responses or live listings ship in the repository. Offline tests use synthetic responses for malformed payloads, query scope, price semantics, scheduler recovery, link attribution and history.

For monthly US electronics percentiles and computer family medians from the separately licensed research files, see [auction statistics](AUCTION_STATISTICS.md). Their group counts stay outside the live listing ledger.
