# Dated public hardware schedules

PC-115, January 1, 2027. Documentation review only. No network client, quotes, buyer credentials, listing writes, bids or orders. No license for retaining and comparing contractor price files was supplied or established for either program. Zero schedule file requests, zero contracts or amounts retained. Live volume, freshness, duplicate rate and rejections remain unmeasured.

| Candidate | Meaning | Evidence still needed |
| --- | --- | --- |
| [New York OGS, award 22802, 26-01](https://online.ogs.ny.gov/purchase/snt/awardnotes/7360022802RFQ26-01_HowtoUse.pdf) | Configuration totals for eligible New York authorized users. Options can replace part of a standard configuration. | Reuse terms for the selected manufacturer's exact Attachment 1 edition, amendments, dates, service coverage and unit basis. Never add replacement prices to a complete configuration. |
| [Washington DES](https://des.wa.gov/purchase/how-use-statewide-contracts) | Statewide schedule prices can be ceilings. Use requires an eligible organization and contract usage agreement. | Identified contract, contractor price file, explicit free history and comparison rights, applicable quantity tier and amendment lineage. A ceiling cannot establish an actual paid amount. |

The local mapping accepts operator-reviewed **complete** schedules. No claim that either agency uses this schema. Pass an array of releases into `schedules(editions, query)` or use the CLI below. Each release is a replacement snapshot for the same program, contract and manufacturer. Preserve earlier snapshots in the input. A different amendment on the same effective day is ambiguous and blocks that contract. Keep every revision outside Git. The permission declaration documents a review and cannot create rights.

Run `node index.mjs /local/approved.json 2026-08-01 WA-usage-agreement 10` in this directory to inspect contract lines as known on August 1, 2026 for a quantity of ten. See [the synthetic input](../../../test/contract-schedules.test.ts) for the exact schema. New York uses NY-OGS and NY-authorized-user. Supply an opaque review ID with documented scope, no personal information. The review must remain valid today even for historical use.

A schedule can take effect retroactively. Select the latest effective edition already published by the requested date and never fall back after withdrawal or expiration. Review priceable quantities separately from valid historical lines. The count of retained lines excludes invalid, repeated and replayed lines. Service bundles remain labeled and cannot establish hardware-only costs. Preserve the authorized input to reproduce a previous revision. Remove access to the input when required. No database or server changes.
