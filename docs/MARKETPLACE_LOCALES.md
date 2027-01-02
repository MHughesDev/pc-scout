# Marketplace locale access

PC-116 · January 1, 2027. No buyer search grant, credential, licensed history or quota was supplied for these markets. No provider requests were made. Verified regional additions and retained observations both remained zero. Source population, historical reach, real rejection rates, duplicates and freshness are unknown.

| Market | Review | Remaining gate |
| --- | --- | --- |
| [Mercado Libre Argentina](https://developers.mercadolibre.com.ar/en_us/net/items-and-searches) | Account inventory queries can list a seller's items. That permission cannot establish general buyer access. | Require explicit no-cost keyword searches on the MLA route, native price comparisons, display and history. Confirm request allowance and expiry independently. |
| [Rakuten Japan](https://webservice.rakuten.co.jp/documentation/ichiba-item-search) | The Ichiba keyword API version 2026-07-01 uses an application ID and access key. | Neither credential nor confirmed terms for archival, commercial comparison, attribution and repeated use are available. No live integration. |
| [Allegro Poland](https://developer.allegro.pl/news/serwisy-zagraniczne-allegro-dodalismy-nowe-parametry-wyszukiwania-na-liscie-ofert-x565R2W36Iw) | The documented listing search distinguishes marketplace from language. | Obtain client credentials, confirm current endpoint eligibility for a buyer application, access to Polish offers and rights to retain observations. Fixture only. |

For MLA the existing `MELI_ACCESS_TOKEN` and explicit `PC_SCOUT_MLA_APPROVAL=search-and-history` gate remain mandatory. The approval asserts authorization outside the application. A seller token alone is insufficient. Leave unset in this checkout. Restrict page allowance to the permitted scope, keep rescheduled reads within the grant, and revoke configuration and stop the process before any permission expires.

## Argentina checks

`PC_SCOUT_MLA_PAGES` defaults to one. Use a number from 1 through 5 only within a documented allowance. The transport requests at most 50 results per page on the fixed MLA route. It uses local offsets confirmed against response metadata. A missing paging object stops further reads. A short unpaged result is a single sample with unknown overall coverage. Truncation, repeated pages, changed totals, credential changes and incomplete pages cannot establish complete market coverage.

Keep original wording, condition text and the explicitly supplied ARS or USD amount. Spanish condition labels are mapped separately. A bare grouped price such as `1.222` is ambiguous. The local decimal form `1.222,50` and API decimal form `1222.50` are both supported. Installment amounts, shipping promotions, unidentified variations and positive quantity hints are insufficient to establish a price, free freight, an orderable child or verified stock. Item timestamps must carry offsets. Use `mlaLocalDay` for the Buenos Aires calendar day, keeping the original instant separate from collection time.

From `apps/server` run `node --import tsx --test ../../packages/providers/test/mla.test.ts ../../packages/engine/test/quality.test.ts test/scheduled.test.ts`. The generated two-page Argentina exercise returned eight candidates, one duplicate, five exclusions including two price rejections, and two distinct item IDs, with zero new IDs on replay. No verified stock, independently identified child variants or real offer ages were measured.
