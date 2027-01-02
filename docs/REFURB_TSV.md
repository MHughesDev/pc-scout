# Authorized refurbished hardware TSV

Use this parser for a single supplier’s own, permissioned export of used or refurbished PC hardware. It accepts a subset of the [Merchant Center product file format](https://support.google.com/merchants/answer/12631822?hl=en) using the [product data specification](https://support.google.com/merchants/answer/7052112?hl=en). The format does not supply inventory or grant permission. PC Scout makes no Google or merchant request during parsing. Offline tests use generated records only.

Supply the exact approved hostname, market, product scope and the time the export was observed. Keep each merchant’s IDs separate across sellers and markets. Never use the import time to make an old offer look current. Provide UTF-8 tab-separated text with a header and up to 5,000 data records, 256 columns and 5 MiB. A byte-order mark, LF or CRLF separators, quoted fields, doubled quotes and embedded line breaks in quoted fields are supported. Check the rejection count on each import.

| Attribute | Handling |
| --- | --- |
| `id`, `title`, `link` | Required. Supply one stable ID per offer and a direct HTTPS URL on the approved hostname. Credentials, nonstandard ports and unknown query fields are rejected. Standard tracking parameters and fragments are dropped. Variant, SKU, ID, product ID, color and size parameters may remain. |
| `condition`, `availability` | Required. Only `used` and `refurbished` with `in_stock` or `out_of_stock` qualify. The export records the supplier’s claim at observation time. It provides no independent verification. |
| `price` | Required. A positive amount followed by a space and uppercase ISO currency, such as `240.00 USD`. The amount covers the whole minimum purchase. It is never divided into an inferred unit price. |
| `multipack`, `is_bundle` | A merchant-defined count of 2–999,999 identical products becomes lot size. It does not represent available stock or manufacturer kit layout. Exclude mixed bundles and offers with installment or subscription pricing. |
| `sale_price`, `sale_price_effective_date` | Accept a lower amount in the original currency. A sale without a range applies immediately. With a range, use the offer time from the inclusive start until the exclusive end. Dates require explicit zones, for example `2026-09-10T00:00Z/2026-09-15T00:00Z`. Retain the original amount during the sale. |
| `expiration_date` | Reject a row when the source’s display window has expired. This does not establish that an item sold. |
| `brand`, `mpn`, `gtin`, `description` | Retain a bounded brand, part number, single checksum-valid GTIN and up to 2,000 characters of product description. No order, account, tracking or image columns are imported. |

The parser rejects malformed framing, invalid observation times, duplicate recognized headers, missing required headers and oversized exports as a whole. Rows with mismatched field counts, unsupported terms or unsafe links add to the rejection count. Repeated IDs among correctly shaped rows exclude all their occurrences to avoid resolving conflicting offers by row order.

Use product-only descriptions. Keep personal data, credentials, signed links and wholesale cost details out of these files. The parser does not interpret destination-specific shipping, warranty length, repairs, taxes, fees, stock counts, minimum order terms outside the supported columns or whether a refurbisher is manufacturer-authorized. Verify those details with the supplier.

## Extended US resale evidence

As reviewed January 1, 2027, [Dell Outlet](https://www.dell.com/en-us/shop/outlet/lp/outlet-why-refurbished) describes multiple condition categories. Grade and warranty still require item-specific evidence. [B-Stock](https://bstock.com/blog/buying-basics-all-about-manifests/) describes mixed liquidation manifests. A retail estimate cannot price a pallet. No authorized Dell Outlet or other refurbisher history file was supplied. No B-Stock or Liquidation.com manifest and associated bid history grant was supplied. No source calls, downloads or new retained records. Dates, duplicate rates, rejects, grade completeness and freshness remain unknown for each candidate.

The [resale module](../apps/server/src/inventory/resale/index.ts) takes the local [secondary JSON exchange](SECONDARY.md), separately from the basic TSV parser. Require supplier permission covering local processing, comparison and retention and remove private information first. Use US/USD, a direct link without parameters and `priceEvidence` on each offer. Use `fixed-ask` for refurbishers. B-Stock and Liquidation.com require a whole-lot manifest and either `reported-bid` with positive bid count or `opening-ask` with zero bids. Only map evidence taken directly from the corresponding publisher field. Do not supply MSRP or estimated retail as a price. No sale, delivery or availability is inferred.
