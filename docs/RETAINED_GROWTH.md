# Retained growth and independent source diversity

**Hold pending private evidence.** No approved 30-day operating window, host, limits, reviewed source identities, daily accounting or dated snapshots were supplied. No recurring publisher or real additions can be certified here. The offline command cannot grant rights, start a service or attest to commercial readiness. The [seven-day operating trial](TRIAL_REPORT.md) requires its own evidence.

## Freeze a private route register

Keep the crosswalk and documentary evidence private. The register accepts numbered aliases such as `source-1`, `publisher-1`, `operator-1`, `endpoint-1` and `provider-1`, each with one to five digits and no leading zeros. One source represents a reviewed combination of publisher, operator, endpoint, provider, region and purpose. Count the original data issuer as publisher, the service controller as operator, the logical feed as endpoint and the PC Scout adapter as provider. Two adapters over one feed retain one endpoint. A mirrored feed cannot add an independent publisher.

Record the two-letter region and one purpose per route. Reference publications need published evidence. Stock needs a verified active observation. Settlements need independently verified payments. Keep price estimates, bids, asks and removals out of settled sales. Review authorization for each purpose, region and period before setting approved. A recurring route needs eligible checks with usable retained results on at least two different UTC dates. The report deduplicates recurring publisher counts by region and purpose and across the installation.

## Thirty consecutive UTC days

Use a separate, approved operating host, start midnight, reviewed ceilings for total wire requests and peak bytes and a daily organic-addition target in one named unit. Daily request totals include policy, metadata, failures and retries. Use a dedicated operational dataset with all tests, rehearsals and trial records excluded. The reader rejects simulation labels. Operators must independently verify the provenance of the inputs.

Collect 31 unmodified PC-163 JSON summary exports named by the midnight date, such as `2026-01-01.json`. Freeze writes across midnight and sampling for at most five minutes. Record integer UTC freeze boundaries, independent reopened reference row counts and proven settled sale counts. Retain every original digest privately. The reader recomputes each ordered summary digest and requires all three retained census fields. Mixed-time filesystem samples never establish census totals.

A missing boundary is null and requires an explicit gap on both affected dates. Use a gap reason of snapshot, interrupted, permission or incomplete with empty checks and flows. Unknown requests or peak bytes on gap days must be null. Preserve the corresponding operational logs for review. A gap can show a measured net change between available boundaries, but contributes no attributed additions or eligible checks. Budget uncertainty blocks complete accounting.

## Private input contract

Use an owner-only local directory with an absolute, canonical path. Store regular, single-link files owned by the operator at mode 0600. Individual files are limited to 16 MiB and total input to 256 MiB. Never commit reports, keys, credentials or the private alias crosswalk. From `apps/server` run `node --import tsx bench/retained-growth.mjs /private/directory`. The command reads `growth.json` and dated summary files and writes JSON to standard output.

| Object | Required data |
| --- | --- |
| Root | `kind` equal to `private-operations-v1`, `hostAlias` such as `host-1`, `approved` true, `startMs`, `maxRequests`, `maxBytes`, `target`, `sources`, `boundaries`, `days` |
| Target | `unit` and positive integer `organic` for each UTC day |
| Source | `source`, `publisher`, `operator`, `endpoint`, `provider`, `purpose`, `region`, `approved` true. At most 128 sources |
| Boundary | `frozenFromMs`, `frozenUntilMs`, `reference_rows`, `settled_sales`. Use null for an unavailable boundary |
| Day | `date` as YYYY-MM-DD, `gap` null or reason, `requests`, `peakBytes`, `checks`, `flows` |
| Check | `source`, `result`, `finishedMs`, `requests`, `usable`. One consolidated outcome per source per measured day |
| Flow | `source`, `category`, `unit`, `before`, `after`, `incoming`, `organic`, `backfill`, `revisions`, `duplicates`, `erasures`, `losses`. At most 512 cells per measured day |

Times are UTC milliseconds. All counts are nonnegative safe integers. Use one of reference, stock or settlement for purpose. Qualifying results are published, verified_active and payment_verified respectively. They require a real eligible request that day and a positive independently verified count of retained usable rows in reference_rows, listings or settled_sales respectively. Record the time of that check and all wire attempts for that route. Other results are empty, failed, cached, interrupted or not_due with zero usable. Only not_due has null finishedMs and it has zero requests. Independent logs must demonstrate access, actual receipt, verification and retention. A source declaration alone cannot prove ownership or verification.

## Attribution and reconciliation

Assign each key to one route and one category for the entire period using first attribution. Keep the original attribution through corrections. For a shared product use a stable first contributor and resolve ties before counting. Use a PC Scout part category, pc or unknown. Count products, listings and observations separately against their PC-163 summary fields. Count reference_rows and settled_sales against separate reopened manifests. A listing from a dated reference does not prove live availability.

For each source, category and unit, compare the private opening and closing key sets. Classify new retained keys by current activity or earlier work recovered. Match revisions only to surviving opening keys. Keep repeat keys out of additions. Explain removals by approved erasure or retention operations and record unexpected loss separately. Preprocess the day's private change log into one disposition per key plus duplicates. Reconcile incoming to organic plus backfill plus revisions plus duplicates. Reconcile closing to opening plus organic plus backfill less erasures and losses. A missing previously populated cell, substitution of source or a changed frozen count fails review.

Daily rows carry source, region, purpose, category and unit. Period totals sum only measured days. Each unit's request ratios divide the same whole measured request budget by either organic or all additions. A zero denominator yields null. Never combine these ratios across units. The target counts measured dates meeting the specified organic minimum. No target is inferred for another unit.

The report version is `pc-scout.growth.v1`. Exit 0 means arithmetic is ready for independent review. Exit 1 indicates valid but incomplete or loss-bearing evidence. Exit 2 indicates missing, inconsistent or over-budget evidence. A review result conveys no authorization, deployment state or commercial readiness. Remove private inputs according to the agreed retention policy. There are no writes to undo.

Run `node --import tsx --test test/retained-growth.test.ts` in `apps/server` to exercise synthetic branch and arithmetic controls. Keep these controls out of the private measurement period.
