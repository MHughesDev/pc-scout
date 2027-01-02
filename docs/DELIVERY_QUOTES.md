# Delivered-price checks

Start with one offered sale unit in the source currency. Stock, modules in a kit and the number of units in a lot are separate. The optional adapter charges describe a single declared destination. Tax, incremental freight, duty and other fees are additional whole-offer amounts. A source must explicitly state zero for an included or waived charge, including the buyer premium. A premium amount already accounts for any quoted rate. A percentage alone is insufficient.

PC Scout adds safe integer minor units, following each currency's precision. A missing, mixed-currency or over-precise component withholds the total. Return eligibility is a separate term. It has no implied cash value. A destination must also be present in the listing's shipping claims. The provider's market has no role in that decision. Synthetic checks cover JPY, USD and KWD. No provider is assumed to publish every component.

## Comparison bases

Lowest item price and lowest item plus shipping remain separate subtotal comparisons. Limits normally follow the shipping checkbox. Choose Lowest complete delivered quote and a two-letter destination for strict ranking and limits. Complete charges, a fixed ask, matching destination and known condition are required. Each kept quote is converted once, after native arithmetic, using the pinned search rates. The final score contains the selected target amount or one exclusion reason. An unranked listing can still be inspected without limits. With limits it cannot pass. Group comparisons also separate different stated charges.

A bid, simultaneous buy-now, wanted post, negotiable offer, multiple sale units or ambiguous hardware claim cannot compete with a single fixed ask. A possible deposit, box-only listing, accessory or partial kit calls for inspection. No rule uses low price alone. Median comparisons use item plus shipping among like configurations and conditions. Delivered-price searches are interactive only because stored alert snapshots lack the incremental destination charges. The saved-query validator rejects such schedules to prevent a misleading item-price notification.

## Offline browser check

Build the web bundle, then run from apps/server with a local Chrome executable.

```sh
node --import tsx ../web/scripts/release-scenarios/quotes.mjs
```

Use PC_SCOUT_CHROME to select the executable. The script runs a synthetic provider, a memory-only inventory, the local search and event endpoints and a disposable browser. At 1280 and 390 pixels it reconciles one complete quote (9,544 USD minor units), a partial-cost exclusion and a packaging warning. It verifies the FX publication date and exact item selector, color and fragment without following the link. The scenario demonstrates the contract only. It establishes no live checkout coverage.

The original item and shipping subtotal and stock warning stay visible on each card. Expand Cost details to inspect native charges, destination, missing components, returns and conversion date. Every source and related link uses its own original URL after outbound safety checks. No variant is constructed from a guessed product match.
