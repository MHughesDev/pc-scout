# PC-27 · US surplus electronics bids

Use **Search** in live mode. Enter a hardware keyword such as `PowerEdge R815` for PCs or `RTX` for graphics cards. Choose **Auction**, clear **Exclude bulk lots** and leave nearby pickup off. An exact closing-hour filter works. For recurring checks, explicitly select **BidProwl (US surplus)** in [saved searches](SCHEDULED.md), choose a conservative interval such as daily and enable collection only for specific parts you want to watch.

The server sends the keyword to [BidProwl](https://bidprowl.com/developers). Keep private information out of keywords. This free route needs no key or account. It requires `PC_SCOUT_MODE=live` and a 2–100 character search phrase with at least two letters or numbers. Empty queries, disallowed punctuation, fixed prices, excluded lots, image requirements, posted-age limits and radius or pickup-only restrictions skip the source before a request.

## What a price means

The price and any bid count refer to a whole lot. A positive reported USD current bid and positive bid count are both mandatory. Every result must have an active status, a future UTC close, a unique listing ID, a US state or territory, a BidProwl link and a hardware title matching the search terms. The adapter skips per-unit bids, starting asks without bids, future starts, conflicting currencies and ambiguous dates. Where present, a plausible opening bid or buy-now amount stays separate. Neither supplies the current bid.

The exact item count is shown when explicitly reported. The normalizer can also label a count inferred from the title. Neither determines stock. The listing can contain mixed equipment. Check the linked auction for the manifest, current deadline, reserve, condition, premiums, tax, pickup and shipping. Source status can lag the auctioneer. Titles alone can miss relevant items and misclassify accessories. No auctioneer page, private data, photo or contact details are fetched. No bid is placed.

## Access and limits

Only the [published free search tool](https://bidprowl.com/developers) is used. The [API reference](https://bidprowl.com/developers/reference) defines USD cent units. Each search makes one [stateless MCP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) POST to `https://bidprowl.com/api/v1/mcp` calling `search_listings` for page 1 of electronics. At most 50 rows, one request per second per process, no retries, redirects, shared price cache or follow-up detail reads. The HTTP runtime limits response size and duration. A reported total beyond the received rows marks a partial search. Never treat missing lots as sold.

The [usage terms](https://bidprowl.com/terms) permit applications using the documented API within its limits and require attribution to each listing under the developer rules. Use the link supplied with each result. Keep local watches narrow. Do not mirror, redistribute or rebuild a competing index. The advertised free key quota does not establish an anonymous allowance. Respect any service cooldown and review limits before enabling recurring requests. This adapter cannot use paid operations or a personal key. Direct access to underlying marketplaces remains separate and subject to their own restrictions.

## Reproduce a single check

A targeted doctor probe searches ten PowerEdge candidates without saving anything. It can fail or return no active bids as auctions close.

```sh
PC_SCOUT_MODE=live pnpm sources:check --provider=bidprowl
```

To reproduce the retained search, use a disposable local database and a live server. Submit the following body once to `POST /api/search` on loopback, observe its result stream, then inspect **Inventory** filtered to `bidprowl`. Restart with the same database and check the history. No other source is selected by this body.

```json
{"mode":"pc","q":"PowerEdge R815","includeProviders":["bidprowl"],"listingTypes":["auction"],"excludeLots":false,"perProviderLimit":50}
```

## Measured checks

On January 1, 2027, four targeted checks of the PC-27.2 adapter ran through the real search engine, collection handler and a separate temporary SQLite ledger for each query. Each used a single uncached request and one page. The count retained equals the count matched and read back after closing and reopening each ledger. The measurements describe that sample only.

| UTC | Search | Received | Inactive or unsupported bid | Title or scope mismatch | Parse rejection | Retained | Partial | Elapsed ms |
|---|---|---:|---:|---:|---:|---:|---|---:|
| 18:13:22 | PC · PowerEdge R815 | 1 | 0 | 0 | 0 | 1 | No | 5,216 |
| 18:13:30 | PC · Optiplex | 50 | 37 | 4 | 0 | 9 | Yes | 5,540 |
| 18:13:37 | GPU · RTX | 25 | 23 | 0 | 1 | 1 | No | 3,435 |
| 18:13:45 | Memory · DDR5 | 10 | 10 | 0 | 0 | 0 | No | 3,987 |

All 11 retained observations had an attributed URL, city, current bid, bid count and deadline. Two had a lot size. None had a known condition, premium, opening bid or buy-now price. No storage rejects or accounting discrepancies occurred. Two complete reads qualified for the seven-day network match counter. The partial Optiplex read and empty DDR5 result did not. The temporary databases were removed. No raw responses or live listings ship in the repository. Offline tests use synthetic responses for malformed payloads, query scope, price semantics, scheduler recovery, link attribution and history.

For monthly US electronics percentiles and computer family medians from the separately licensed research files, see [auction statistics](AUCTION_STATISTICS.md). Their group counts stay outside the live listing ledger.
