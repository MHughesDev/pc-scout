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
