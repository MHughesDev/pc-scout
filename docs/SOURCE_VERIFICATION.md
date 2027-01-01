# PC-16 · Offer integrity and source verification register

This register separates offline adapter behavior from permission to collect, endpoint availability and current coverage. No row below has passed a live acceptance check. Keep PC-16 open until each candidate is verified or explicitly retired. Do not enable sample providers.

| Family | Offline evidence and unit | Validation still required |
| --- | --- | --- |
| Shopify products feed | One listing per product and variant ID, link with selected variant, attributes, SKU, barcode, price, compare-at price and unavailable signal | Verify each of the eleven candidate domains in the [registry](../packages/providers/src/catalog/storefronts.ts), permitted discovery route, region, currency and whether the feed actually exposes the same purchasable variant |
| WooCommerce Store API | Exact minor-unit conversion, currency, SKU and unavailable state for individually priced rows. Skip a variable parent's range | Both sample registrations remain demo-only. Identify an approved store, then verify variant discovery and pagination against the storefront |
| Best Buy | One offer per SKU with manufacturer, model, UPC, condition, shipping and separate local availability hints | Verify key access, current fields, store and destination semantics, pagination and stock against a public product page |
| JSON-LD product page | Explicit offers, relative links, quoted currencies, named sellers and unavailable status. Ignore bare aggregate low prices | No new source is active. Confirm discovery permission, identify the relevant product node and verify product group mapping, variant URLs and region |
| RSS and Atom | Explicit regional prices and valid item or alternate links. Reject missing prices, discounts and contradictory asks | Check feed availability, category path, regional price syntax, use restrictions and representative links separately per feed |

A zero quantity represents an explicit unavailable signal. Unknown quantity stays absent. These are observations, not independent inventory verification. A missing shipping quote stays unknown. Shopify candidates currently target US storefronts and the normalizer falls back to USD where the products feed omits a currency. Verify the operating currency before promoting any domain. Resellers may publish placeholders or disagree with checkout. Retailer SKU and manufacturer identifiers require independent validation before merging products.

## Opt-in verification

1. Verify source permission, robots requirements, credential scope, budget and retention terms first. Use an approved test category and no personal information. If the route is unavailable, mark it blocked rather than trying alternative access methods.
2. Run the configuration-only doctor, then use the [targeted live probe](PROVIDERS.md) only for an authorized registered provider. A positive probe requires a normalized row but does not establish the accuracy of its fields.
3. Compare representative variants against their destination pages. Record source ID, UTC timestamp, checked region, test term, request and page counts, raw and usable rows, evidence of price, availability and shipping, and expiry of the verification. Omit credentials, private identifiers, raw responses and customer details.
4. Keep a source unverified on missing or ambiguous fields. Document any region-specific limitations. Recheck after adapter or endpoint changes. Confirm results also survive the search filters, grouping and a persisted history read.

Offline tests use hand-authored data. No retailer snapshots, credentials or production payloads are required. Reference material includes the [WooCommerce Store API](https://developer.woocommerce.com/docs/apis/store-api/), [Shopify variant reference](https://shopify.dev/docs/api/liquid/objects/variant), and [Best Buy developer portal](https://developer.bestbuy.com/apis). Verify the actual endpoint's units independently of any reference covering another interface.
