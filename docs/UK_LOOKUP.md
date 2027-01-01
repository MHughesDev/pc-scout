# PC-23 · Experimental UK price lookup

Use **Search → UK prices · GBP · Experimental** with `PC_SCOUT_MODE=live`. Enter a part number or name, confirm sending that query and select **Look up UK prices**. Each submission requires fresh consent. Editing the query resets consent and clears results. Closing the dialog discards the query and results and cancels pending work.

This lookup is separate from provider searches. It never uses the main filters, inventory, persistence, exchange rates, rankings, scheduling or alerts. PC Scout displays what VantaSpec observed at the stated time. Check the seller for current stock, delivery, tax and final cost.

## Access and privacy

The [public price API documentation](https://vantaspec.com/api-docs) describes anonymous browser access from any origin and asks clients to pass through tracked links. The [terms](https://vantaspec.com/terms) prohibit unauthorized extraction. This feature uses only the published public search API. No crawling, product page extraction, feed redistribution or price history storage. Review the [privacy policy](https://vantaspec.com/privacy) and [retailer disclosures](https://vantaspec.com/retailers) before use.

1. Opening the dialog and typing make no requests. On submission the browser checks local `GET /api/health` without the query. Only a healthy live server enables the external request.
2. The browser calls `GET https://vantaspec.com/api/v1/public/products?q=…&limit=5` once, omitting cookies, API keys and the referrer. The service can see the query, browser origin and IP address. Enter only part information. No query or results are sent to the PC Scout server. Browser developer tools and the external service may record network activity.
3. No retries, prefetching or pagination. The provider documents 30 calls per minute per IP. Each tab spaces attempts at least 2.1 seconds apart. A 429 triggers a cooldown of at least a minute, extended by a readable Retry-After header. Other tabs and users on the same IP can share a quota.
4. The dialog displays attribution and at most one current in-stock GBP price per returned product. Offers need a positive numeric price in whole pennies, a timestamp within seven days allowing five minutes of clock skew, and supported HTTPS product and purchase links. Unknown hosts are skipped. The provider's tracked purchase URL is preserved, including parameters. Clicking outbound links can earn VantaSpec a commission and is subject to the destination's own policies.

## Verification and limits

The API contract and a current [product page](https://vantaspec.com/products/amd-ryzen-7-9800x3d) were reviewed on 1 January 2027. The research client could not retrieve the API response. Live JSON shape, browser CORS and outbound redirects remain unverified. The host list is intentionally limited to reviewed domains and may omit some shops. Changes to the API or its link format can yield an error or skipped results. No claim of live coverage is made.

`pnpm test` discovers `apps/web/test/uk-lookup.test.ts`. All responses are synthetic and injected. No CI requests to the provider. For a manual check in a browser, first confirm fixture mode blocks the lookup. In live mode make one consented lookup for a part number. Inspect the network panel for the local mode check, one public GET and no automatic follow-up. Confirm the visible GBP price, seller, checked time, attribution and unmodified link against the response. Close and reopen the dialog to verify it is blank.
