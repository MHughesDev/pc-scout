# Local product catalog

The [inventory](INVENTORY.md) stores offers and their individual timelines. A product groups compatible offers across sellers. Source, price, condition, stock, shipping and offer history stay on each offer. Search results still use the in-session grouping rules.

## Review a match

Start the server at least once to create the inventory. Use Node 22.13+ and the same absolute `PC_SCOUT_DB` path or OS account as the server. The CLI opens an existing file, applies pending migrations and loads current model references. Follow the inventory backup instructions before upgrading. There is no HTTP administration endpoint.

Run from the repository root.

```sh
pnpm --filter @pc-scout/server exec tsx src/inventory/catalog-cli.ts review
pnpm --filter @pc-scout/server exec tsx src/inventory/catalog-cli.ts products
```

Replace the last command argument to inspect or update the catalog. Read pages return up to 30 rows. Pass the last indicated ID as the optional cursor.

| Command | Result | Cursor |
| --- | --- | --- |
| `review [after]` | Unresolved offers, identity evidence and candidate products | decisionId |
| `products [after]` | Product evidence and linked offer counts | productId |
| `members productId [after]` | Independent latest offers, currencies and timestamps | offerId |
| `decisions offerId [after]` | Mapping history from oldest to newest | decisionId |
| `fields productId [after]` | Individually sourced specifications with conflict flags | id |
| `reference gpu rtx-5090` or `reference cpu i9-14900k` | Exact core model lookup | — |
| `backfill [limit]` | Process up to 1–100 old offers, default 50 | — |
| `recheck [after]` | Preview previously automatic links that need review under current evidence rules | nextAfter (offer ID) |
| `recheck-apply [after]` | Re-evaluate the same page under a write lock and append review decisions where necessary | nextAfter (offer ID) |
| `correct offerId decisionId productId` | Link the offer to an existing product of the same kind | — |
| `correct offerId decisionId none` | Remove a link or dismiss a review item | — |

For pre-catalog inventory, repeat `backfill` until it reports zero. Each transaction considers the latest observation of previously unprocessed offers only. A new live observation updates the catalog in the same transaction as the ledger write. Replays and older deliveries leave the current decision intact.

Review the evidence and candidate products before changing a link. A correction needs the currently active decision ID and fails if another change won the race. To undo it, find the prior product in `decisions` and submit that product ID with the newest decision ID. Use `none` to remove the association. The decision history stays intact. Corrections affect one offer. They do not reassign the global identifier, merge products or erase the seller's price history. Changed identity evidence on a corrected offer triggers a new review.

## Matching evidence

Automatic links use a check-digit-valid GTIN, or a structured manufacturer and exact part number with a digit. UPC-A and EAN aliases normalize to a 14-digit representation. A valid checksum cannot verify ownership. Part numbers retain punctuation and suffixes. Store SKUs, ASINs and title similarity alone cannot establish a match.

The catalog keeps available model, revision, pack size, hardware variants and provider region. Region describes the marketplace. It does not prove the hardware's country of manufacture. Stock quantity never determines pack size. Variant differences, including a missing variant detail on one side, send the offer to review. Other review reasons include inconsistent GTINs, bundles, unknown identifiers, contradictory keys and a new alias on an existing product. Missing identifiers are common. Unmatched offers still retain full inventory histories.

### Reassess older automatic matches

Use `recheck` to preview 30 offers at a time. Pass the same cursor to `recheck-apply` to act on that page. The first page takes no cursor. Follow `nextAfter` until it is null, even if the page contained no automatic matches. Each application runs against the latest local evidence in one transaction. It can move an outdated automatic link into review. It never creates another product, changes manual links, migrates a global key or removes an observation. Repeating an applied page leaves its review decisions intact. Use `correct` with the active review ID to reverse a change.

The check compares the retained origin and latest snapshot to the product identity, including single-letter revisions, package size, explicit lot evidence, RAM layout, XMP, EXPO and on-die ECC. Checksum failures, multiple incompatible identifiers, contradictory attributes and wildcard board revisions are held for review. A product born from conflicting evidence cannot accept another automatic member. Earlier collectors may have discarded fields. Reassessment cannot recover evidence absent from those snapshots. Start with `backfill` for offers without any decision. A parser upgrade never launches a full-database reassessment on startup.

### Controlled identity trial

The [cross-provider regression set](../apps/server/test/identity-vetoes.test.ts) has six compatible pairs and 19 pairs requiring separation. All records are generated. The two providers have independent histories. Compatible controls include an equivalent EAN, case differences, differing in-stock quantities, an identical revision, equivalent kit layout and the same hardware in refurbished condition. Refurbished prices stay outside the new-price comparison. Negative controls include bundles, lots, alternate part suffixes, disputed identifiers, mismatched modules, packs, profiles and revisions.

| Automatic result | Main at 14aa5ba | PC-47 |
|---|---:|---:|
| Linked compatible pairs | 6 / 6 | 6 / 6 |
| Incorrectly linked veto pairs | 12 / 19 | 0 / 19 |
| Veto pairs kept separate | 7 / 19 | 19 / 19 |

This deliberately adversarial set measures the specific rules above. It provides no estimate of accuracy across unseen sellers or products.

## Specification evidence

The CPU and GPU tables use the existing core taxonomy rows and a content hash per release. Previous releases remain available by version through `ledger.catalog.specs.reference(kind, modelId, version)`. These local hints have no independently verified source license. They do not populate verified product specifications automatically.

An operator who checked a source and its usage rights can call `ledger.catalog.specs.attest(productId, claim)` in local server code. Supply a consistent field path including units, a scalar value, an HTTPS source URL without credentials, query or fragment, the actual license, the check time in epoch milliseconds (`verifiedMs`) and confidence from 0 to 1. The method stores the recording time, ignores duplicate claims and retains different values side by side. The conflict flag considers all evidence for that field, even across pages. The server never fetches the URL or adjudicates conflicting claims.

## Historical retail references

Expand **Price history** for a saved part in Inventory. PC Scout checks its latest observation against the local [US price archive](MARKET.md). An exact match shows the part, identifiers, historical Sunday low, store, date and source release. A missing Sunday price stays unknown even if an earlier day had a price. The reference excludes delivery and tax. Check current availability and any pickup requirements with the seller.

The lookup requires an automatic catalog decision on a new, single-product US fixed-price offer in USD. The archived release must have been published by the time the offer was observed. Later releases can reveal identity conflicts but cannot supply a price from the future. Whole systems, auction bids, used goods, lots, preorders, flagged listings, zero stock and manually corrected or unresolved links receive no reference price. Inventory stock quantity never sets the pack size.

Only a checksum-valid GTIN or an exact structured manufacturer and part number can establish a candidate. Every supplied key must agree. A shared key across product IDs or a revision to category, maker, MPN or UPC across loaded weeks sends the candidate to review. Hardware revisions, parsed attributes, differing pack sizes and conflicting finish words can veto a match. RAM requires a known memory generation, module count and per-module capacity on both sides. A product title alone cannot establish a connection. A checksum cannot establish identifier ownership, and unreported variants may still be missed.

This lookup is read-only. It does not write inventory, issue search requests, change catalog decisions or affect alerts, valuation or seller rankings. The archive remains separate from the offer ledger.

- `GET /api/inventory/1/reference?observationId=2` uses the IDs from the inventory page. A newer observation returns HTTP 409. Refresh inventory before retrying. A missing offer returns HTTP 404. Only a `matched` response includes a product link and a nullable USD price in cents. The `review` and `excluded` responses carry a reason.
- `GET /api/collection/reference-coverage` measures the loaded archive. Identifier coverage uses the last row of each product. Conflicts consider every loaded week. Refreshing the archive rebuilds the index on the next lookup.

### Measured coverage

The 12 packaged releases through December 27, 2026 contain 2,278 product IDs. On the most recent row for each, 2,129 carry a checksum-valid GTIN and 2,263 have a usable manufacturer and part-number pair. Five GTINs and four manufacturer/part-number pairs appear under more than one ID across releases, affecting 18 products. Fifty-six products have revised identity fields, four of which also have shared identifiers.

The offline [reference test](../apps/server/test/reference.test.ts) builds a synthetic new US offer from each product's last archived identifiers, name and category. It checks every returned ID against the source product. The trial produced 1,813 matches with a measured close and 113 with an unknown close. It withheld 281 memory products with incomplete kit evidence, 18 with shared keys, 52 more with revised identifiers and one motherboard whose “rev.1.x” does not identify a specific board revision (ID 30021). No match returned a different product ID. These counts measure consistency on controlled inputs. Live matching rates need separately acquired offers.

The archive adapts [Pricify (pricify.ai)](https://pricify.ai) weekly publications under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [data notes](../apps/server/src/market/data/README.md) describe the changes.
