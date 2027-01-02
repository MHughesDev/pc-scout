# PC Scout release decision

**Hold commercial release, private host commissioning and redistribution.** Local evaluation with disposable fixtures and permitted dated reference material can continue. There is no deployment, continuous worker, paid call or public artifact in this decision.

## Evidence boundary

The baseline for the following observations is the January 1, 2027 Main checkout `0437119d7bd94074b900d42f5f0c954115bc44ac`. Later integrations require a fresh run on their own revision. No evidence from a different revision opens a gate. A clean-install run of the independent [health audit](HEALTH_RECONCILIATION.md) matched 37 of 39 measures with no discrepancies. Successful HTTP requests and scoped sellers had no measured denominator. The empty local installation had zero canonical products, identifiable listings, verified active offers and observations. No operator database or credentials were inspected.

The [edition check](RELEASE_MEASUREMENTS.md) returned 68,376 dated daily lows, 3,202 prior-only closes, 209 catalog asks, 25,180 collapsed regional title/price points and 6,483 storage asks. The sum is 103,450 source-specific historical values under that definition. The [regional panel expansion](REGIONAL.md) added 702 collapsed points to the earlier 102,748. It excludes ZIP multiplication, overlapping group-level measurements, bids and receipts. There were 1,813 unreported daily lows, 55 withheld closes and four corrections. Six HDDHunt periods and three TechFuelHQ model-series dates have gaps. Fifteen model-group and catalog overlaps are possible. An absent product price does not establish a recoverable missing edition.

Configuration-only diagnostics classified 179 registrations as 60 awaiting grants, 27 needing credentials, 35 disabled, 34 fixture-only, 22 file-only and one unprobed. Configuration counts do not measure live success or give an external market denominator. Use the fresh command below for a different checkout. No price, seller, inventory or accuracy percentage is extrapolated to the external market.

After integrating the remaining prerequisites at Main `eda072839787fcc16714d4f0e104089fcff9f1b5`, the no-grant control holds all three [live journeys](../apps/server/bench/approved-scenarios.mjs) without sending requests. PC-169 has no authenticated private period. The 30-day code exercise uses generated snapshots only. For the conservative commercial review the checker requires the declared organic target on all 30 days and at least one recurring US stock route. It reports no external coverage fraction.

## Capability decisions and next evidence

| Capability | Demonstrated locally | Remaining hold and responsible role |
| --- | --- | --- |
| Private evaluation | Fixture searches, migration, disposable rollback, redaction and same-origin checks. | Release owner must reproduce the [offline rehearsal](PRIVATE_RELEASE.md) using the pinned package manager on the exact release revision. Recheck platform-specific file permissions. |
| Authorized US shopping | Memory, whole-system and damaged lot controls compare engine, stream, browser and reopened observations. Native bids, subtotal and fully evidenced delivered costs use distinct comparisons. | Acquisition owner must review search, retention and comparison grants. Complete all three approved journeys, including a recurring fixed-price route and current auction access, source comparison, restart and expiry. |
| Provider reliability | Independently measured attempts, HTTP counters where available, age targets, queue outcomes, partial results and local incidents. | Measurement owner must confirm active schedules, measured provider windows and cleared incidents. Missing targets, sparse samples and cached results leave compliance unproven. |
| Sustained inventory | The growth checker reconciles distinct source scopes and frozen UTC boundaries. | Operations owner must supply 31 opening/closing snapshots across 30 consecutive authorized days, organic targets, backfill, revision, loss, erasure and actual request and storage costs. No live accumulation period is on record. |
| Capacity | The [mixed recovery baseline](MIXED_SCALE.md) verified 1,000 products, 10,000 listings and 100,000 observations together with no replay additions. Its 100k stage recorded 3,859 rows/s and 457,543,680 peak file bytes on disposable storage. | Infrastructure owner must certify 1 million products, 10 million listings and 100 million observations together with clean recovery. Single-table or interrupted trials cannot qualify. |
| Continuity and deployment | A local [recovery drill](RECOVERY_DRILL.md) rehearses a fenced writer and backup reconciliation. | Operations owner must approve the host, failover storage, time and loss objectives, real operating cost and rollback owner before a separately authorized commissioning decision. Historical synthetic timings are insufficient. |
| Full benchmark | A bounded sample and importer checks are available. | PC-80 remains conditional until the acquisition owner reconciles an authorized complete publication, license, omissions and replay. |
| Matching quality | Generated controls can expose false merges, splits, conflicts and abstentions. | PC-131 requires independently labeled, blinded field cases with a prespecified support and precision threshold. A parser score or automatic-link rate cannot establish precision. |
| Settlement | The valuation pipeline distinguishes asks, bids, explicit proof and reversals. | PC-133 requires independently verifiable payments and reconciled reversals. No proof of actual paid prices was supplied. |
| Redistribution | Private exports omit raw text, seller identifiers and queries. The [distribution review](DISTRIBUTION.md) verified 25 files totaling 3,594,323 bytes for local preview only. | Release owner must establish rights, edition, attribution and exact approved payload independently for every artifact. A local preview alone has no distribution authority. |

Priority order is to establish source rights and comparison evidence first, then run the private growth and recovery window, and then certify scale and cost on the intended hardware. In parallel, obtain field labels and settlement evidence. Keep each unreviewed publication, benchmark, exchange or source extension out of any broader claim even if the narrower pilot receives approval.

## Reproduce without collection

Run in a clean checkout with dependencies already installed. The readiness command returns 1 for a hold and 2 if the assessment could not be completed. It opens no provider endpoint, does not consume a host grant and never starts a worker. The local assessment uses the disposable empty installation. A separate operator audit must use an eligible, closed backup on an approved private machine.

```sh
cd apps/server
node --import tsx --test test/readiness.test.ts
node --import tsx bench/reconcile-health.mjs
node --import tsx bench/releases.mjs
node --import tsx src/doctor.ts --json
node --import tsx bench/readiness.mjs
```

An optional final argument to the last command is a private, owner-only, regular JSON file up to 16 MB. Keep this outside the checkout. Never attach operator receipts, device paths, credentials, raw seller records or complete source pages to a PR. Only use aggregate evidence. A digest binds content and cannot establish the identity, authority or independence of a reviewer.

The file has version `pc-scout.readiness.v1`, a 64-hex `scope` fingerprint for one approved commissioning scope, and `receipts` keyed by the capability names printed by the command. Each entry contains the exact `task`, `workstream`, and `purpose` from the exported requirements table, matching scope, full 40-hex Git revision, observedMs and expiresMs, distinct producer and reviewer fingerprints, a grant fingerprint, approved boolean, aggregate report and digest. Fingerprints and digest are 64 lowercase hex characters. Digest is SHA-256 of the UTF-8 JSON.stringify representation of the report, with its original key order. Recheck scope, independent custody, deletion requirements and permissions outside this tool. On POSIX the file must have no group or other permissions.

Pass the full aggregate outputs for the release rehearsal, mixed recovery, private recovery drill, live exercises and retained growth. Add the approved opaque source registry from the private operating plan to the growth report as sources. It is used to recompute recurrence, source diversity, daily requests, qualifying checks and flows. For incidents use the measured health incident summary with expectedProviders from the independent schedule census. For the other capabilities use reviewed numeric summaries meeting the explicit predicates in [readiness.mjs](../apps/server/bench/readiness.mjs). The distribution preview deliberately reports a hold. Missing receipts, a dirty checkout, scope drift, unsupported substitutions, future dates, expired evidence, a failed reconciliation or an altered digest block advancement. Receipts expire at the earlier of their own deadline and 30 days after observation. Rehearsal, growth and recovery checks also use their underlying measurement cutoffs. A provider window can impose an earlier incident deadline. A permission change or incident invalidates reliance immediately. Even a fully reconciled receipt allows only manual review. The command cannot commission, publish, restart, authorize a purchase or clear deployment.

## Reversal

The designated release owner holds the switch. No named operator has accepted that role in this checkout. On a failed gate, stop the affected trial, retain redacted diagnostics, disable dispatch and preserve the last known-good compatible application and verified backup. Reconcile later erasures, budget consumption and grants before restoring one writer. A failed package review discards only the private preview. Reverting this assessment has no inventory migration or production effect.
