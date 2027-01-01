# Interpreting grouped search results

A search can find the same listing through several sources. Open the comparison under a card to inspect each observation, or clear **Group exact matches** to see every source on this page as a separate card. The result limit applies to the server's ranked rows. Expanding a group reveals all sources already returned for those rows. It never runs another search.

The first offer follows the requested sort. A cheaper source can appear lower in the comparison. Listed amounts are reported in the source currency. **With shipping** requires equivalent known shipping quotes. **Item only** means every source lacks a shipping quote. Neither includes unreported taxes or fees. Demo links remain disabled.

## Evidence and limits

- An exact group has a shared destination, title (ignoring case and whitespace), seller label, hardware, condition, shipping terms, currency and region. Different provider IDs are required. Tracking keys are removed from comparison URLs. Unknown query keys, merchant selectors, repeated parameter values and fragments remain significant. Inconsistent product codes, ambiguous same-provider IDs, missing seller labels, unknown condition, auctions, pickup, lots and bundles prevent automatic grouping.
- A shared product code can connect separate offers with a consistent check-digit-valid GTIN, title, specifications and variant evidence. A check digit cannot verify who assigned a code.
- A possible repost also shares the public seller profile URL, displayed seller name, price and offer terms across exactly two providers with different listing URLs. The app shows the connection without merging either row. Neither a profile nor a seller label proves ownership.

Only direct matches count. No chain of partial matches creates a larger group. Each advisory link names one other result on this page. Search grouping never writes to the [persistent product catalog](CATALOG.md) or removes an offer from the [inventory](INVENTORY.md).

## Offline evaluation

The labeled pairs in `packages/core/test/groups.test.ts` require all five positives to group and all twenty negatives to remain separate. They cover tracking links, selected variants, barcode aliases, conditions, freight, profile conflicts and near-identical revisions. The previous 0.90 character-shingle threshold admits the Rev A and Rev B example. Exact title agreement rejects it. A 500-variant example requires one incoming mirror to group only with its selected variant. A three-source example verifies that an advisory match cannot bridge a group.

These cases are synthetic regression checks. They give no estimate of precision or recall across live marketplaces. The conservative rules can miss valid reposts when providers differ on title, seller details, shipping or product attributes.
