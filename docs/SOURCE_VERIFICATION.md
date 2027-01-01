# PC-16 · Retail source verification

**No retailer has passed live acceptance.** The register contains 59 regional profiles, 57 merchant input contracts and two keyed API integrations. Zero routes ship approved. A profile is a host and input policy, not evidence that someone publishes this format. No paid service, retailer quota, account, purchase or raw customer data was used for this change.

The [January acquisition audit](ACQUISITION.md) covers live auction and community reads separately. These results do not confer retailer authorization.

## Coverage and access review

The [profile list](../packages/providers/src/catalog/retail-profiles.ts) is authoritative for domains, countries, currency and route options. Run the configuration report below for a per-source result, including the last reviewed UTC timestamp (currently null for every source). The following restrictions apply even to a technically working route.

| Profiles | Input and offline evidence | Live disposition |
| --- | --- | --- |
| Best Buy US | [Products API](https://bestbuyapis.github.io/api-documentation/), active catalog, AND keywords, SKU order and paging. UPC, MPN, sale and regular prices, online and store hints, lowest quoted shipping. | Blocked pending developer key and additional rights. [Standard terms](https://developer.bestbuy.com/legal) limit temporary performance caching to 72 hours. Do not use a standard key for historical ingestion. Store signal is not specific to a location. |
| Woot US | [Computers feed and read-only getoffers lookup](https://developer.woot.com/). Resolve up to 25 mixed-price offers per page to item IDs, options, prices, condition and available identifiers. Reject app-only or expired offers. | Key and retention approval absent. Published budget is one request per second, 1,000 per UTC day. Set a separate daily limit across all processes using the key. No member shipping assumption. No item-specific stock from a parent offer. |
| Amazon US | Explicitly licensed merchant input only. ASIN from direct product path, seller-scoped ID. | No [Creators API](https://affiliate-program.amazon.com/creatorsapi/docs/) requests. [Associates policies](https://affiliate-program.amazon.com/help/operating/policies) restrict price tracking, retention and reuse. Obtain specific rights before use. |
| Newegg US and CA | Item links and SKU, separate USD and CAD feeds. | [Affiliate participation](https://www.newegg.com/promotions/affiliate_program/affiliate.html) and [seller APIs](https://developer.newegg.com/newegg_marketplace_api/) do not establish general search and archiving rights. No private backend. |
| Walmart US | Seller-specific offers with item links. | [Affiliate API terms](https://www.walmart.io/termsandcondition) constrain use. Retired the unsupported single-key configuration. |
| AliExpress US, Alibaba US and Temu US | Require explicit USD and a direct item link. Alibaba requires single-unit minimum evidence. Never import negotiated ranges, lot floors or welcome-only offers. | Independent authorization and a compliant feed are missing. No browser, seller account or affiliate endpoint is used. [Temu partner terms](https://partner.temu.com/protocol/temu_partner_platform_terms_20250523.pdf) need review for the intended use. |
| Micro Center, B&H Photo, Adorama | Direct product links, conditional merchant input or approved scoped sitemap. | No storefront approval. No local stock inferred. [B&H](https://affiliates.bhphotovideo.com/Agreement.htm) and [Adorama](https://www.adorama.com/api/getContent?contentName=Affiliate_Agreement&output=desktop) partner programs require a separate scope check. |
| Other US stores | Manufacturers include Dell, HP, Lenovo, ASUS, MSI, Samsung, Framework, Kingston and Patriot. Commercial suppliers include CDW, Connection and Insight. Memory and specialist candidates include [MemoryC](https://www.memoryc.com/computer-memory/ddr5/c-251/crucial/b-213), [Central Computers](https://www.centralcomputer.com/), [OWC](https://eshop.macsales.com/) and [Titan Rig](https://www.titanrig.com/). | Domain candidates only. Verify regional price, actual purchasable product, response units, permission, retention and refresh frequency. [Adafruit](https://www.adafruit.com/products_api) deferred pending approval for tracking and scheduled cache requirements. |
| Independent stores and boutique builders | Per-variant Shopify, WooCommerce variations, feed or approved sitemap plus JSON-LD. | Retired automatic Shopify discovery on the eleven inherited guesses. A route option does not identify the store platform. All three illustrative registrations stay fixture-only. |
| Regional retail | Canada (3), UK (5), Germany (4) and Australia (4), pinned to CAD, GBP, EUR and AUD. | Licensed merchant data only. No FX substitution or locale guessing. |

## Run a check

From the project root, with the workspace dependencies installed, inspect all retailers without network activity.

```sh
pnpm --filter @pc-scout/server exec tsx src/retail-check.ts
```

To retain a dated merchant export, follow the [licensed file importer guide](RETAIL_FILES.md). The importer requires explicit comparison and history rights, rejects ambiguous snapshots and writes to an isolated import namespace.

An operator with an authorized download can inspect normalized offers locally without live mode or a database. This POSIX example uses a local file. The summary omits the offers unless requested. Input is bounded to 8 MiB of UTF-8. The preview is limited to 500 offers. It cannot change any last-verified date or create a live inventory point.

```sh
pnpm --filter @pc-scout/server exec tsx src/retail-check.ts --provider=memoryc-us --stdin --offers --q=DDR5 < approved.tsv
```

Use [Merchant RSS 2.0](https://support.google.com/merchants/answer/14987622?hl=en) with the Google namespace or a headered CSV/TSV. The same parser handles a supplied snapshot and an approved HTTPS feed. These are input contracts, not promises of a native export from a given retailer.

- Require `id`, `title`, `link`, `price` with ISO currency, such as `110.00 USD`. Use one price for the whole purchasable variant. Require stable external IDs for the lifetime of the route. Never change ID meaning between refreshes.
- For US marketplace profiles and Newegg Canada supply a stable nonpersonal `seller_id` and optionally `seller_name`. Set `minimum_order_quantity` to the actual minimum. Only 1 is supported when supplied and it is mandatory for Alibaba. Exclude tiered or conditional pricing before ingestion. Keep a kit distinct from a quantity discount.
- Optional columns include `item_group_id`, `availability`, `condition`, `sku`, `mpn`, `gtin`, `brand`, `size`, `color`, `multipack`, `sale_price`, `sale_price_effective_date`, `expiration_date`, and `shipping`. Prefer explicit UTC timestamps. A shipping field like `US:::5 USD` is country-wide. Narrower destination, loyalty and conflicting rates do not establish free shipping. See [sale dates](https://support.google.com/merchants/answer/6324460?hl=en) and [shipping](https://support.google.com/merchants/answer/6324484?hl=en).
- A zero quantity is explicit unavailability. Unknown quantity and unquoted shipping stay absent. The lowest quoted shipping amount is not a guarantee for a specific address. Check condition and variant pricing at the store.

## Authorize one route

Use only a documented, no-cost grant that permits automated access, comparison, display, storage and history under the configured retention and request budgets. Do not activate a source if the contract requires tighter controls than this system provides. Configure the server at startup. Never include secrets or query strings in paths. The following intentionally expired example uses a fictional path. It grants no permission.

```json
{
  "memoryc-us": {
    "permission": "collection-comparison-and-history",
    "region": "US",
    "currency": "USD",
    "until": "2000-01-01T00:00:00Z",
    "route": "merchant",
    "path": "/approved-example/parts.tsv"
  }
}
```

Set `PC_SCOUT_RETAIL_ROUTES` to the JSON object keyed by provider ID. Replace the example scope with the actual authorized details. Restart after changes. Expired routes stop scheduling. Scope expiry does not erase historical rows. Remove data through maintenance in accordance with the agreement.

| Route | Additional inputs and bounds |
| --- | --- |
| `api` | Best Buy requires `BESTBUY_API_KEY`. Woot requires `WOOT_API_KEY`. No path or host override. Up to five numbered feed pages and at most one Woot detail batch per page. |
| `merchant` | Approved path to a fixed same-host publication. No arbitrary URL, redirect, cross-host feed, signed URL or user-supplied search endpoint. Only use current snapshots explicitly licensed for the observed cadence. |
| `shopify` | Confirm the exact host and major-unit decimal prices at `/products.json` before use. Up to five numbered pages. Check every store separately. [Shopify Ajax](https://shopify.dev/docs/api/ajax/reference/product) and [Liquid](https://shopify.dev/docs/api/liquid/objects/variant) use different conventions. |
| `woo` | [Store API](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/products/) product pages plus declared variations share five requests, excluding robots. Currency and minor units come from the published price object. |
| `sitemap` | Supply approved `path` to XML and `products` directory prefix ending in a slash. Optional `children` prefix permits two matching child maps. Queryless product pages on the same origin only, up to five, prioritized by search words. See [sitemap protocol](https://www.sitemaps.org/protocol.html) and [product groups](https://developers.google.com/search/docs/appearance/structured-data/product-variants). Only explicit product offers count. Structured offers use bounded IDs derived from cleaned selectors and seller and variant evidence. A prior JSON-LD key cannot be assumed equivalent. |

For non-API routes, `host` may select the catalog's exact host or its bare equivalent where the listed host begins with www. The policy check requires a readable robots file. Disallowed routes, unsupported delays, missing policy, redirects and oversized responses stop rather than trigger another transport. Scheduled requests include policy and detail lookups in their budgets. Routes must be checked for access limits separately.

With `PC_SCOUT_MODE=live` and a valid scoped grant, a targeted probe consumes real quota. The retailer tool requires one explicit provider, limits the sample to 10 rows, six HTTP attempts and 12 seconds, and does not write inventory.

```sh
pnpm --filter @pc-scout/server exec tsx src/retail-check.ts --provider=bestbuy --probe --q=DDR5
```

The report separates access, readiness and verification. Inspect request/page counts, raw and rejected rows, normalized, matching memory, usable and explicitly active counts, shipping, identifiers, price discounts and truncation. `normalized` means a sample passed the parser. Unknown inventory can still be usable. The memory count applies the parts filter to the sample. A query with only unrelated rows returns `no_matches`. Whole-system detection is title-based and can miss unusual builds. `checkedAt` is the probe time and `lastVerifiedAt` comes only from the reviewed register. A restricted, empty, partial or unverified outcome is insufficient for acceptance.

## Acceptance log

Offline evidence consists of hand-authored contracts and mocked HTTP. The repository tests exercise every profile, selection, normalization and the engine-to-SQLite path. No copied retailer payloads, personal data, secrets, or fabricated verification dates are stored. The merchant fixtures use illustrative item IDs and are never requested.

For each permitted live check document the adapter revision, exact route, UTC time, expiry, region, term, measured counts and omissions here. Confirm SKU, currency, price, stock, delivery and variant selection against representative destination pages. Check filters, grouping and a retained history read before adding a reviewed row to [retail-health.ts](../packages/providers/src/catalog/retail-health.ts). Recheck after any route or adapter change. Never publish credentials, raw requests, private payloads or customer identifiers. Keep unsupported sources unapproved.

Community feeds remain outside this retailer acceptance set. The earlier offline RSS and Atom cases cover explicit regional prices and valid item or alternate links. Separate city, category and language checks remain with PC-17.
