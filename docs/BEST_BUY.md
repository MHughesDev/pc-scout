# US Best Buy product checks

Reviewed January 1, 2027 for PC-76. The [API terms](https://developer.bestbuy.com/legal) limit ordinary performance caching to 72 hours. Do not authorize this history route with a standard key alone. A separate agreement must cover the intended access, comparison, display and retention. Check free quota across clients and operator deletion obligations independently.

Use the [retailer grant](SOURCE_VERIFICATION.md) with ID `bestbuy`, route `api`, region US, currency USD, permission `collection-comparison-and-history`, an exact UTC expiry and no path or host override in `PC_SCOUT_RETAIL_ROUTES`. Supply `BESTBUY_API_KEY` outside the repository. Restart after changes. An expired grant or missing key cannot start a search. A key change ends a multi-page pass before the next page.

No key or grant was available for review. No Products requests or live observations were made. Initial and final retained inventory from this exercise are both zero. Live yield, exclusions, dates and freshness are unknown.

## Reading the results

The [Products schema](https://bestbuyapis.github.io/api-documentation/) exposes a last price update field. It does not establish a discount start or end. Reject malformed and future update timestamps and restricted price displays. Suppress discount claims when the sale flag is false. Only use an explicit online signal for active availability. Store hints cannot locate a branch or prove stock. The lowest quoted shipping applies only to a US online offer without mandatory home delivery. Actual destination and fees remain unverified.

Use the [temporary trial](MARKET_TRIAL.md) for an approved part check. For approved PC comparisons use a separate whole-system query restricted to `bestbuy`. Compare distinct stored SKU keys at reopen, optional UPC and shipping coverage, observation counts and lifecycle state. The transport requests SKU order and stops at five pages or the caller limit. Missing pagination evidence, conflicting boundary prices or availability, changing page totals, out-of-order SKUs and interrupted tails cannot verify a complete read. The page limit does not prove how many SKUs were omitted.

Reproduce the intercepted checks from `apps/server` with `node --import tsx --test test/best-buy-ledger.test.ts ../../packages/providers/test/best-buy.test.ts`. The generated PC and RAM trial used three pages of three, four rows, one duplicate, no rejections, three SKU observations after reopen, one UPC, one shipping quote and two online signals. One store-only hint remained unknown. The temporary database is removed. A separate eight-row quality exercise had one duplicate and four exclusions. Neither exercise measures real coverage.
