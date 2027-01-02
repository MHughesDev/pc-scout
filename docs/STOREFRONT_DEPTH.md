# Independent store review and variation depth

January 1, 2027 · PC-107. No approved `PC_SCOUT_RETAIL_ROUTES` entries are available here. No platform, URL pattern or stock state was inferred from a merchant name.

| Candidate | Evidence | Remaining access |
| --- | --- | --- |
| [MemoryC](https://www.memoryc.com/help/b2b-sales.html) | Reseller program advertises stock and delivery data. | Obtain an authorized catalog method and permission for comparison, storage and updates. A reseller price may require eligibility. |
| [Central Computers](https://www.centralcomputer.com/) | Retail site identified. No approved product or variation route supplied. | Obtain a merchant export or scoped product and child access with pricing units, request allowance and expiry. |
| [Titan Rig](https://www.titanrig.com/terms-of-service) | Terms review incomplete. No catalog agreement supplied. | Check automated retrieval, reuse, attribution, display, archive and withdrawal obligations before activation. |

No merchant feed, storefront or robots requests were made by PC Scout. Zero approved routes, zero new retained variants and no change to verification time. Real catalog size, dates, completeness, rejected and duplicate counts remain unknown. Only use the [scoped retailer process](SOURCE_VERIFICATION.md) after a documented free grant and protocol review for the exact host.

## In-flight continuation

The [WooCommerce Store API](https://developer.woocommerce.com/docs/apis/store-api/) reader keeps separate parent and variation page numbers. Each child request repeats the exact numeric ID set supplied by its catalog parent batch and increments only the local page number when the response explicitly declares more pages. Completed IDs leave the missing set. The same batch can return the same child twice, but the result contains it once. Errors, omissions and repeated pages mark partial evidence and unvisited child slots contribute to the capped counter. Parent and variation requests share five reads, the original signal and the offer cap. Only the caller's authorized host and path are considered. A new invocation starts at the first catalog page.

Shopify reads only the existing approved major-unit products route. An empty variant list, a changed duplicate availability, quantity or price, or a large array of at least 250 options flags incomplete evidence. This last rule is a conservative warning given [Shopify's discussion of large products](https://shopify.dev/docs/storefronts/themes/product-merchandising/variants/support-high-variant-products). No other Shopify interface is presumed equivalent.

Run `node --import tsx --test ../../packages/providers/test/storefront-pages.test.ts` in `apps/server`. The generated split child page exercise reads two parent pages and two child pages. One parent declared three children. All three were returned once plus a simple product. Two children had known quantities including one unavailable. One duplicate was excluded. Four stable offer IDs remained after replay, zero additional IDs. The omission and repeated-page cases each left one unvisited child. The failed detail request left two. These are offline counts only. There is no cross-run checkpoint or removal based on incomplete pages.
