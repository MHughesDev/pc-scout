# PC-34 · US price checks

The [CheapSetup MCP reference](https://cheapsetup.com/mcp) documents a free read-only search and individual product lookup across US stores. No account or API key is required. The publisher checks prices several times a day. The [terms](https://cheapsetup.com/terms) restrict automated collection. Use these two documented operations only in response to a person's individual lookup. No background checks, prefetch, export, price history import, scraping or database access. The separate [research data API](https://cheapsetup.com/data) requires permission and provides aggregates, with different coverage and licensing.

## Access review on January 1, 2027

| Source | Permitted route and evidence | Boundary |
|---|---|---|
| [CheapSetup](https://cheapsetup.com/mcp) | `search_products` for a named US part and `get_product` for a selected result. Verified the official tool descriptions and JSON layout. A CORS preflight from a loopback origin returned 204 and allowed the required headers. | Display per lookup. Amazon, Best Buy, eBay and Walmart prices must stay on the publisher's page. No access to data exports or recurring ingestion assumed. |
| [VantaSpec](https://vantaspec.com/api-docs) | Separate [UK comparison](UK_LOOKUP.md) in GBP through the public products API. | No storage or exchange-rate conversion. The retailer's terms, tracking and final price still apply. |
| [PC Build Calculator](https://pcbuildcalculator.com/ai) | Free build suggestions, compatibility and estimated performance. | No individual product search contract. [Terms](https://pcbuildcalculator.com/terms) restrict copying site content automatically. No collection enabled. |
| [Adafruit](https://www.adafruit.com/products_api) | Official product API for store integrations. | Permission needed for this use. No new retailer grant or quota assumed. |

Lookups count separately from verified live providers and stored observations. A comparison page may group several variants, stores or sellers. A model name alone cannot identify an exact kit.

## Run a check

1. Start the server in live mode. Open **Search → US prices · USD · CheapSetup**. Enter a product name or part number and optionally choose a category. Select the consent box and submit. The browser sends the trimmed keyword and selected category once.
2. Read the store name, exact title, reported availability, checked time and USD asking price before shipping and tax. Open the comparison link to confirm current terms. Some store buttons on CheapSetup earn the publisher a commission.
3. **Check stores on CheapSetup** sends the selected ID once. This is a separate action. The response can group a 32 GB stick with a 2×16 GB kit or different latency variants under one model. Compare titles individually. The expanded list retains separate store and seller fields when supplied. Prices from different variants never replace the original product price.
4. Close the dialog to discard results and cancel any pending request. Editing the query or category resets consent. A new submission requires fresh consent. No lookup can place an order.

The local mode check sends no query. The browser contacts only the documented HTTPS endpoint `https://cheapsetup.com/api/mcp` with a stateless [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) request. The provider can see the term or product ID, category, browser origin and IP address. Enter only public part details. PC Scout omits cookies, credentials and referrer information, rejects redirects and requests no browser caching. Browser developer tools and the external service may still retain traffic.

Each lookup has a 12-second deadline, one provider operation, no automatic retries and a 512 KiB decoded JSON limit. The browser may also perform a CORS preflight. The publisher documents 60 lookups per minute per connection. PC Scout spaces submissions at least 1.1 seconds apart within one tab. A 429 response imposes a pause of at least a minute, extended for a longer Retry-After value. Other tabs can share a quota.

A search requests at most ten results in relevance order. Only supported PC categories, eligible CheapSetup links and explicit availability checked within the previous 24 hours qualify. Clock skew is limited to five minutes. Displayed prices must be positive USD amounts in whole cents. Link-only items carry no visible amount. Stale, unsupported or duplicated search records are omitted. A store lookup must match the exact page and category. A different representative product ID is allowed only on a model page and labeled as related variants. The client ignores history fields.

## Measured checks

January 1, 2027. The browser client functions ran under Node with an isolated local health route reporting live mode. The external API responses were real. Each lookup returned HTTP 200 JSON and an Access-Control-Allow-Origin wildcard. No publisher or retailer links were followed. These checks establish response and parser behavior. They do not confirm browser access from every origin, merchant stock or a final delivered price.

| UTC | Query and category | Returned | Visible USD prices | Link only | Skipped |
|---|---|---:|---:|---:|---:|
| 18:18:36 | DDR5 2x16 · memory | 10 | 10 | 0 | 0 |
| 18:18:41 | RTX 5070 · graphics cards | 10 | 4 | 4 | 2 |
| 18:18:46 | NVMe 2TB · SSDs | 10 | 6 | 4 | 0 |

The two excluded GPU results had timestamps older than 24 hours. A separate 18:18:38 check of the first priced memory result returned nine store rows. One had a visible price, two qualified for link-only display and six were excluded. Store rows are a different population from product results. No response or price entered the offer ledger, alerts, market archive or source metrics.

The offline tests use synthetic responses. Linux CI opens the dialog in the built app and checks that changing the term resets consent, fixture mode blocks the lookup and the dialog forgets the term on close.
