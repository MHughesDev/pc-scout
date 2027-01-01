# Reading offer availability

Every live offer has a first and last observation. Inventory evaluates the latest observation against its own collection evidence when the page is requested. Refresh the view to recalculate age. Older price points retain their original signals without making a current availability claim.

| Status | What it means |
| --- | --- |
| Verified active | The listing explicitly reported availability on a recent, successful, measured request with no reported listing cache use or accounting issue. This is point-in-time evidence. Verify stock at checkout. |
| Ended | The published deadline passed. That does not prove a sale. |
| Removed | The source explicitly marked the offer removed in a qualifying observation. |
| Unavailable | The source reported unavailability or zero quantity in a qualifying observation. |
| Stale | The last observed search began outside the configured freshness window. |
| Unknown | Evidence is missing, conflicting, unmeasured, potentially cached, inconsistent with the clock or from an incomplete read. |

An outage, an empty result or a narrower search cannot mark older inventory as sold. A later explicit observation can supersede an earlier removal. Older observations arriving late extend the price history without taking precedence. The measurement is conservative across a provider attempt. Reusing an access policy does not affect listing freshness. Reusing an offer response excludes that provider attempt from new history, leaving the previous observation to age normally. Earlier releases combined cached access policies and cached listings in the same counter. Where those measurements are ambiguous the inventory still reports unknown availability.

## Freshness policy

The default freshness window is 15 minutes for a known two-letter market and five minutes otherwise. The window begins when the search starts. These defaults are local display policy. They establish no guarantee from a seller.

To override them, set `PC_SCOUT_FRESHNESS_MINUTES` in the server environment before startup. For example, `US=10,CA=15,*=5` allows ten minutes for the United States, fifteen for Canada and five elsewhere. Use unique two-letter market codes or a single wildcard with whole minutes between 1 and 60. Invalid values stop startup. This setting cannot schedule a search or authorize a provider request.

The current [inventory](INVENTORY.md) read and the latest entry in its price history return a lifecycle object with the state, evidence code, region, freshness window and verification timestamp when applicable. A provider may never supply an explicit signal. In that case an offer can have an observed price with unknown stock.
