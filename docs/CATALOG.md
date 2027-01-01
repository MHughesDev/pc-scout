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
| `correct offerId decisionId productId` | Link the offer to an existing product of the same kind | — |
| `correct offerId decisionId none` | Remove a link or dismiss a review item | — |

For pre-catalog inventory, repeat `backfill` until it reports zero. Each transaction considers the latest observation of previously unprocessed offers only. A new live observation updates the catalog in the same transaction as the ledger write. Replays and older deliveries leave the current decision intact.

Review the evidence and candidate products before changing a link. A correction needs the currently active decision ID and fails if another change won the race. To undo it, find the prior product in `decisions` and submit that product ID with the newest decision ID. Use `none` to remove the association. The decision history stays intact. Corrections affect one offer. They do not reassign the global identifier, merge products or erase the seller's price history. Changed identity evidence on a corrected offer triggers a new review.

## Matching evidence

Automatic links use a check-digit-valid GTIN, or a structured manufacturer and exact part number with a digit. UPC-A and EAN aliases normalize to a 14-digit representation. A valid checksum cannot verify ownership. Part numbers retain punctuation and suffixes. Store SKUs, ASINs and title similarity alone cannot establish a match.

The catalog keeps available model, revision, pack size, hardware variants and provider region. Region describes the marketplace. It does not prove the hardware's country of manufacture. Stock quantity never determines pack size. Variant differences, including a missing variant detail on one side, send the offer to review. Other review reasons include inconsistent GTINs, bundles, unknown identifiers, contradictory keys and a new alias on an existing product. Missing identifiers are common. Unmatched offers still retain full inventory histories.

## Specification evidence

The CPU and GPU tables use the existing core taxonomy rows and a content hash per release. Previous releases remain available by version through `ledger.catalog.specs.reference(kind, modelId, version)`. These local hints have no independently verified source license. They do not populate verified product specifications automatically.

An operator who checked a source and its usage rights can call `ledger.catalog.specs.attest(productId, claim)` in local server code. Supply a consistent field path including units, a scalar value, an HTTPS source URL without credentials, query or fragment, the actual license, the check time in epoch milliseconds (`verifiedMs`) and confidence from 0 to 1. The method stores the recording time, ignores duplicate claims and retains different values side by side. The conflict flag considers all evidence for that field, even across pages. The server never fetches the URL or adjudicates conflicting claims.
