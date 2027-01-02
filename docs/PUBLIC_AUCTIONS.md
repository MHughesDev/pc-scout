# US federal computer auctions

In **Inventory**, expand **U.S. government auction history** and select a price series. Search by title, city or lot ID, choose a hardware group and state, cap the USD amount or order by latest close or price. The table links to each original GSA auction page. Some links may have expired. Opening the archive reads a local snapshot without contacting a marketplace.

| Price series | Source evidence | January 1 edition |
| --- | --- | ---: |
| Reported bids | Positive `current_or_final_bid` and positive integer bid count. Covers May 6 through December 30, 2026. | 1,013 |
| Opening only | Positive `starting_bid`, blank `current_or_final_bid` and exactly zero reported bids. Covers September 7 through December 28, 2026. | 169 |

Each amount applies to the whole lot, which can include many computers, mixed hardware or scrap. An opening amount is an ask. A reported bid cannot establish a final sale, and zero reported bids cannot prove a failed sale. The archive keeps separate arrays and amount fields, defaults to reported bids and never combines both types in price filters or sorting. Neither enters live offers, stock, alerts, seller rankings or per-unit valuations. There is no reliable unit count, premium, tax or shipping quote. Dates have UTC day precision.

## Evidence and attribution

Source — [GovAuctions](https://govauctions.app), [U.S. Government (GSA) Surplus Auction Dataset](https://github.com/benswork-space/us-government-surplus-dataset/tree/c8428c51a7b1bedc7d414817a42db8f5aaf32821), generated 2027-01-01. Copyright © GovAuctions. Released under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). [Publisher's license](https://github.com/benswork-space/us-government-surplus-dataset/blob/c8428c51a7b1bedc7d414817a42db8f5aaf32821/LICENSE). This derivative omits columns, selects records, normalizes whitespace, classifies titles and orders lots by closing date. Preserve this credit and the in-app attribution when redistributing the data. No affiliation or endorsement is implied.

PC-46 reprocessed the January 1 CSV at this same pinned revision (SHA-256 `8779ad919cb50259101071920d4d13d86d8f82c2880f5640035baab84873c005`). The two result sets have distinct IDs and distinct original auction links.

| Stage | Count |
| --- | ---: |
| Published rows | 22,892 |
| Excluded for title or seller type | 21,298 |
| Missing qualifying price and count evidence | 412 |
| Included with bid evidence | 1,013 |
| Included with only an opening amount | 169 |
| Total included | 1,182 |

All 1,182 selected lots have an allowable location label, a two-letter state or territory code and an explicit **As-is** condition. There are 49 distinct state or territory codes. A location can name a facility, and condition alone cannot establish that equipment works. The importer retains only bounded location text and the exact known condition. It discards ZIP codes, unrecognized conditions, descriptions, inferred sale flags and unverified premium defaults.

### Reconciliation with the earlier 968 bids

The [regression test](../apps/web/test/auction-history.test.ts) reconstructs and checks the digest of the prior 968 records. It preserves the original ID, link, title, group, close date, state, bid and bid count for 962 lots. Six titles lacked reliable evidence of the original class. Three server cabinets and a Philips flexible module were included as servers, a monitor riser as a monitor and cubicle desktops as desktop PCs. These six IDs remain documented in the regression test and are excluded from hardware price results.

The revised title rules add **51 bids** including rack servers, storage systems, workstations, peripherals, networking equipment and backup power. Of the 1,013 bids, 334 are classified as laptops, 311 desktops, 91 monitors, 81 networking, 79 servers, 61 other PCs, 24 mixed, 15 peripherals, five backup power and four each components, storage systems and workstations. These title-based groups can miss relevant hardware and can include other items sold with it. No model identity, individual sale or final price has been independently confirmed.

The same-date selection change was reviewed separately from ordinary publisher updates. A second retrieval of all three source files matched every one of the 1,182 records. The automatic replacement rules still refuse changes to earlier evidence, including shifts between openings and bids.

## Reproducible refresh

Run from the repository root with Node 22.13 or newer. This optional one-time check retrieves the three files directly from the publisher's public GitHub repository and compares the derived data against the bundle. It makes no GSA requests.

```sh
node scripts/refresh-auction-archive.mjs --check c8428c51a7b1bedc7d414817a42db8f5aaf32821
```

For a later authorized edition, review the license, schema and date at the publisher. Run the first command once with the full reviewed Git commit. The next commands work offline using the review ticket returned by staging. They require no repeat retrieval.

```sh
node scripts/refresh-auction-archive.mjs --stage <reviewed-commit>
node scripts/refresh-auction-archive.mjs --inspect <ticket>
node scripts/refresh-auction-archive.mjs --approve <ticket>
```

- Staging writes only the selected prior and proposed derivatives with the source digest to the ignored `.pc-scout/gsa-review/` directory. An exact replay issues no ticket. `--preview <sha>` remains a read-only network alternative. Direct CLI `--write` has been retired to require review.
- Compare both edition IDs, dates, source SHA-256, all changed fields and any missing or added lots. A reported bid replacing an opening is one transition on a single lot ID. Count revised prices only within their original evidence class. Reject unsupported facts. Check publication permission again before adoption.
- A ticket is the SHA-256 of both selected snapshots, their source revisions, the proposed CSV digest and format. Record it independently at staging. Trust only tickets from an authorized operator's reviewed staging run. It detects local modification and cannot independently authenticate the publisher or authorize a use.
- Approval fails on regressed dates, reused revisions, a shrinking source, changed credit, missing lots, changed or reassigned links, lower bids or counts, and bids below a previous opening. A concurrent replacement invalidates the old review base. The exclusive `gsa-archive.pending` file guards publication. If a crash leaves this file behind, first confirm there is no active writer.
- Inspect the change to `apps/web/src/data/gsa-archive.json`, update the dated edition counts and regression tests, and run `pnpm verify` before merging. CI reads only committed files and local tests.

For current auctions, see the separately configured [GSA API](GSA.md). Those access requirements remain unchanged.

## Edition history reviewed January 1, 2027

PC-113 checked the publisher's public Git history through `c8428c5` without marketplace requests. The latest CSV matches the pinned digest above. Rebuilding returned 1,182 unchanged lots and **zero additions** versus the application. There was no newer edition to promote. Compared to the earlier December publication, January added 148 bids and 22 opening-only records. Those additions were already present.

[Edition keys](../scripts/auction-editions.json) preserve the full upstream revision IDs, input and derivative SHA-256 digests, exclusions and newly included GSA page numbers for each cumulative edition below. [Reconstruction](../scripts/auction-revisions.mjs) uses the selected January records and verifies each recovered derivative against its digest. This is a further adaptation of the attributed GovAuctions CC BY 4.0 data above. No lot in these seven derivatives changed, disappeared or moved between series. A lot present in multiple publications counts once.

| Publication | Source rows | Reported bids | Opening only | First included in this sequence |
| --- | ---: | ---: | ---: | ---: |
| 2026-08-01 | 9,352 | 355 | 0 | 355 |
| 2026-08-10 | 10,015 | 370 | 0 | 15 |
| 2026-09-01 | 11,694 | 449 | 0 | 79 |
| 2026-10-01 | 13,837 | 516 | 32 | 99 |
| 2026-11-01 | 17,614 | 690 | 124 | 266 |
| 2026-12-01 | 20,147 | 865 | 147 | 198 |
| 2027-01-01 | 22,892 | 1,013 | 169 | 170 |

The four earlier 2026 publications failed the unique-ID check. The June 10 edition had 52 rows beyond distinct IDs, the two June 11 editions each had 46 and July 1 had 41. June 10 remains the oldest unreconciled release. No earlier row was silently linked, dropped from a valid edition or counted as incremental coverage.

### Offline lookup and rollback

For example, reconstruct the December 1 edition with 865 bids and 147 opening prices using the current January baseline.

```sh
node scripts/refresh-auction-archive.mjs --history afad15c3ca1e25e92264374b787bd11c052c31b3
```

An unknown revision, altered historical amount or missing page fails the reconstruction. Keep the January baseline in Git if a later release revises earlier lots. Run this command in a checkout containing the matching January dataset for those seven editions. A revised lot in a later export can invalidate reconstruction against that newer file.

Preserve the reviewed ticket independently and back up its matching local record from `.pc-scout/gsa-review/` before publication. That record contains both filtered editions, including superseded prices, and the candidate CSV digest. Keep a copy with the release evidence. This local review directory is ignored by Git. The bundled snapshot alone cannot reproduce a lost approval record.

To undo an approved local promotion, use `node scripts/refresh-auction-archive.mjs --rollback <ticket>`. Roll back one release at a time. The selected data must exactly match the approved candidate or already be the intended predecessor. Changed files, a different current release or an active writer stop the replacement. A repeated rollback is a no-op. The ticket remains inspectable afterward. Reconcile dated counts and retain Git review for any proposed change to Main.

The [offline tests](../apps/web/test/auction-revisions.test.ts) stage the reconstructed December edition and actual January update in a temporary directory, then check promotion, rollback and replay byte for byte. A separate synthetic revision checks out-of-order rejection. Changed prices and bid transitions are tested on synthetic inputs only. No February edition was fetched or counted.
