# Comparison service evidence

PC-111 · January 1, 2027. Separate comparison observations from an actual merchant feed. Comparison points cannot establish stock, delivery, a new seller or a verified listing.

| Origin | Access decision |
| --- | --- |
| [Geizhals](https://unternehmen.geizhals.at/haendler/technische-details/) | Merchant submission instructions give no downstream historical feed grant. Require an authorized regional distribution and seller/item keys. |
| [PriceSpy](https://pricespy.co.uk/information/how-we-sort-and-rank-products) | Consumer discovery and price ranking do not establish a licensed history export. No approved UK redistribution or merchant crosswalk available. |
| [PriceRunner](https://www.pricerunner.com/info/terms) | Terms limit ordinary site use to private comparisons. Require a separate historical data agreement. |

No calls to these three services, no private endpoints, credentials or redirects. Zero retained lines, no measured live yield, freshness or exclusions. A separate local file review is required for each permitted export.

## Licensed public comparator

[Pricify (pricify.ai)](https://pricify.ai), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Pinned dataset and methodology](https://github.com/pricify-ai/pc-hardware-prices/tree/9da85f23a3f9847f5141842992456ae1d9aedae0/indices). PC Scout retains the original public CSV. Local code parses decimal fields and reconciles dates with the weekly US releases. No retailer pages, predictions or other files are needed. The January review used the public GitHub connector for revision metadata, two documentation files and one data file. No automated refresh.

The six chained indices start at 100. Each daily move uses eligible observed price ratios. Changing availability can change the cheapest shop. The graphics-card launch premium is a separate percentage, not a chained index. Memory and drive levels are USD per GB and per TB respectively. A measured count is a publisher statistic. None of these rows supplies an amount for an individual product, a seller ID, or an observation to add to price history.

From this folder run `node cli.mjs indices ddr5 2026-10-01 2026-12-27` or replace the index key with cpu, gpu, gpu-launch, ddr4, hdd or nvme. The CSV's Git blob d6e34a23365388d2b24c7ae35371ca9b42ad9c92 matched the upstream file. SHA-256 after LF normalization is checked on every read. Withdrawing the file stops access. Revert this isolated module and its tests to roll back. A replacement requires a fresh pin, scope and date review.

The pinned release adds 616 unique US index cells across 88 dates, with 0 duplicate keys, missing dates or rejections. Reopening reads the same keys and adds zero. The 84 days from October 5 through December 27 also appear in the weekly product-day files. Only October 1–3 precede all dated prices including the earlier Sunday recovered from a prior close. The sample ends December 27, five calendar days before review. Separate product history, direct retailer counts and verified availability all gain zero from the aggregate CSV.

For a separately authorized paired file, run `node cli.mjs compare /local/paired.json`. See the [synthetic cases](../../../test/comparison-service.test.ts). Review the mapping before inclusion. Use permanent nonpersonal keyed IDs only, no URLs or credentials. Each file contains one source (geizhals-de, geizhals-at, pricespy-uk or pricerunner-uk), review reference, permission for the intended use and an inclusive permission expiry. Supply direct observations and syndicated points from the same region and time convention. Each cents amount is in the original currency's minor units. Map seller and item to the direct namespace only through a documented crosswalk. Omit both if anonymous. Never infer them from a title or execute a redirect.

Direct and syndicated conflicts are quarantined within their respective inputs. A conflicting direct price prevents an incremental claim. Additional mapped observations and their dates count only against the supplied direct file under the same price basis. The helper is read-only and cannot insert an offer or establish stock. Unknown license, incomplete identity and nonpositive amounts must never increase usable direct coverage.
