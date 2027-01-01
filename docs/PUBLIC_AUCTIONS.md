# PC-21 · Historical government auction bids

In **Inventory**, expand **U.S. government auction history**. Search titles or lot IDs, choose a hardware group and state, cap the bid in USD or order by latest close or bid amount. Each link points to the reported original GSA auction page. Some links may have expired. Opening the panel loads a local read-only snapshot. It does not need a key, login or marketplace traffic.

This is a historical reference. The bid covers the **entire lot**, which can include multiple computers, mixed hardware or scrap. No unit cost can be inferred without a manifest. Closing dates have UTC day precision. Bid counts refer to the reported activity, independent of the lot size. There is no stock signal, shipping quote, premium calculation, tax or delivered total. Do not treat an observed bid as the hammer price or a completed sale. We keep these records separate from the offer ledger, alerts, live search, seller rankings and per-unit valuation.

## Evidence and attribution

Source — [GovAuctions](https://govauctions.app), [U.S. Government (GSA) Surplus Auction Dataset](https://github.com/benswork-space/us-government-surplus-dataset/tree/c8428c51a7b1bedc7d414817a42db8f5aaf32821), generated 2027-01-01. Copyright © GovAuctions. Released under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). [Publisher's license](https://github.com/benswork-space/us-government-surplus-dataset/blob/c8428c51a7b1bedc7d414817a42db8f5aaf32821/LICENSE). This derivative omits columns, selects records, normalizes whitespace, classifies titles and orders lots by closing date. Preserve this credit and the in-app attribution when redistributing the data. No affiliation or endorsement is implied.

The January snapshot came from the full public CSV and its matching license and manifest, retrieved via GitHub. Filtering produced the following counts.

| Stage | Count |
| --- | ---: |
| Published records | 22,892 |
| Excluded by title or seller type | 21,362 |
| Remaining candidates missing an acceptable positive bid and bid count | 562 |
| Included lots | 968 |
| State and territory codes represented | 48 |

All 824 lots from the December edition retained their IDs, destinations, titles, dates, classifications, states and bid evidence. The January edition added 144 lots. A second download reproduced all 968 records byte for byte.

Selected lots closed between 2026-05-06 and 2026-12-30. They include 334 laptop, 312 desktop, 92 monitor, 82 server, 62 networking, 58 other computer, 24 mixed and four component lots. The source's inferred sale flag and starting bids are discarded. The archive requires an explicit `current_or_final_bid` and positive `bid_count`, federal seller type, USD, a past close date relative to publication, a two-letter state or territory and a numeric GSA preview link. The parser rejects duplicate identities and ambiguous input layouts. It ignores free-form descriptions, ZIP codes and personal data. Grouping uses title heuristics and can miss equipment or misclassify mixed lots. No individual lot or final sale has been independently verified.

## Reproducible refresh

Run from the repository root with Node 22.13 or newer. This optional one-time check retrieves the three files directly from the publisher's public GitHub repository and compares the derived data against the bundle. It makes no GSA requests.

```sh
node scripts/refresh-auction-archive.mjs --check c8428c51a7b1bedc7d414817a42db8f5aaf32821
```

For a later edition, review the upstream license, schema and publication date, then inspect the proposed change with `node scripts/refresh-auction-archive.mjs --preview <sha>`. Supply the same full reviewed upstream commit SHA to `node scripts/refresh-auction-archive.mjs --write <sha>`. The command validates the response before replacing only `apps/web/src/data/gsa-archive.json`. An identical edition is a no-op. An older or same-day replacement, a smaller publication, or a missing or changed historical record stops the write for manual review. The command holds an exclusive `gsa-archive.pending` file during replacement. If a crash leaves this file behind, verify no writer is running before removing it. Inspect the diff, update the edition and counts in this guide, re-run the check with the same SHA, and run `pnpm verify` before publishing. Network access is confined to the explicit refresh command. CI uses the committed snapshot and offline test inputs.

For current auctions, see the separately configured [GSA API](GSA.md). Those access requirements remain unchanged.
