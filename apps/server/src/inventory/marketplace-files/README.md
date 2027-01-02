# Private US marketplace comparisons

On January 1, 2027 the [retailer review](../../../../../docs/SOURCE_VERIFICATION.md) still lacked any eligible merchant snapshot or agreement covering repeated price comparisons and durable local display. The offline route uses zero external requests, requires explicit data rights and has no account, affiliate or merchant lookup. The five profiles have zero newly retained direct observations. Their historical coverage, distinct seller variants and actual rejection rates remain unknown.

| Profile | Identity evidence required | Remaining blocker |
| --- | --- | --- |
| amazon-us | Direct selected child ASIN in /dp/ | Independent seller export and price-history license beyond [Associates](https://affiliate-program.amazon.com/help/operating/policies) |
| walmart | Direct child item number in /ip/ | Licensed marketplace export beyond [affiliate terms](https://www.walmart.io/termsandcondition) |
| aliexpress-us | Parent item link and explicit supplier child | Seller variant mapping and USD offer rights excluding welcome terms |
| alibaba-us | Parent product-detail link and explicit supplier child | Authorized unconditional single-unit export without wholesale tiers |
| temu-us | Parent goods ID and explicit supplier child | Licensed single-item USD price beyond [partner terms](https://partner.temu.com/protocol/temu_partner_platform_terms_20250523.pdf) |

Run from the repository root with `pnpm --filter @pc-scout/server exec tsx src/inventory/marketplace-files/cli.ts --stdin < /private/editions.json`. Use a JSON array of two normalized [files](edition.ts) in capture order, at most 8 MiB combined and 5,000 offers per file. Use a common profile, public supplier label and US region. Supply UTC acquisition and grant expiry with milliseconds. Use the rights declaration only after authorization. Keep original files private and delete them when required. Revert this reader to roll back. It writes no database.

Use a stable seller, seller offer ID, parent and selected child identifier. The selected link token follows the table. Price is an ungrouped USD string with two decimal places for the complete variant. The minimum quantity is a positive integer. Conditional prices and minimum orders above one are excluded. Conflicting bindings across two editions block a price movement. Reuse counts include conditional rows, so exclusions can overlap. The CLI reports eligible dated evidence, never writes. An identical pair contributes zero additional evidence.

The separate `--bundle` option checks January 1 [1TB.us CC BY 4.0 item IDs](../../../../../docs/STORAGE_HISTORY.md) locally. Of 119 Amazon observations, 118 resolved to 117 identifiers with one withheld. All 56 Walmart observations resolved to 56 IDs. The other three profiles had zero sample rows. No item token proves a seller-specific quote. No new prices, sales, stock or verified live integrations resulted.
