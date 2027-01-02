# Branch inventory review

PC-104 · January 1, 2027. These US profiles have **no approved branch feed**. Keep them disabled for pickup acquisition until a grant names the method, exact sites, repeated automated reads, comparison, display, retention and free request allowance. Verify the permitted host, route, robots rules and quota across clients before any request. Stock must be bound to the selected branch, item and observation time.

| Merchant | Evidence | Missing for acquisition |
| --- | --- | --- |
| [Micro Center](https://www.microcenter.com/site/content/product-availability.aspx) | Store selection affects stock. Pickup reservations and shipping are separate choices. | A licensed feed with explicit selected store IDs, item identifiers and timestamps. |
| [B&H](https://www.bhphotovideo.com/find/HelpCenter/StoreInfo.jsp) | A warehouse transfer can support pickup. | Direct evidence separating local stock, transfer times and online availability. |
| [Adorama](https://www.adorama.com/help/storepickup) | Eligibility varies by item and a confirmation is distinct from a pickup notice. | A scoped catalog with branch IDs, item-specific pickup eligibility and times. |

Store addresses, estimated service times, online status and generic store-level hints cannot establish an item's local quantity or pickup window. No account, cart, reservation or checkout interaction is permitted by this tool. No live requests or retained rows. Before and after there are zero verified branches. Actual stock, prices, coverage dates and exclusions are unmeasured.

## Compare one licensed local snapshot

Run `node --import tsx ../../packages/providers/src/transports/store-stock/cli.ts 20 < private.json` from `apps/server`. The optional number limits the nearby count in kilometres. The preview accepts at most 2 MiB of UTF-8 JSON and 5,000 rows. It prints aggregate counters only and writes nothing. The [tests](../../../test/store-stock.test.ts) show the complete generated input shape. The format is a normalization target with no claim of native merchant support.

Require version 1, a source ID from `microcenter`, `bhphoto` or `adorama`, its exact registry host, region US, rights `licensed-branch-comparison`, a UTC expiry in `until`, approved `branches`, a common UTC `observedAt`, and `maxAgeMinutes` from 1 to 60 subject to the actual grant. The rights field is an assertion only. Omit personal details. Use public aliases for items and stores. In each row provide the same timestamp and both requested and returned store IDs in `selectedBranch` and `branch`. Use booleans or null for local `inStock`, pickup eligibility `pickup` and merchant-wide `ship`. Optional `quantity` counts units at that store. Supply `from` and `to` together for a pickup window, and `distanceKm` only for a measured distance from a common origin.

Contradictory observations for one branch and item are withheld. Conflicting shipping indicators withhold the online decision across stores. A transfer can support pickup even without local stock. Nearby counts measure pickup eligibility within the radius, including future pickup windows. Missing distances never qualify. The test snapshot had four inputs, one duplicate and three accepted branch items, including one pickup-only item. Two branches shared one shipped offer. One pickup option lacked distance. Replay yielded identical counts.
