# Measuring product linkage

**Data health → Specifications → Product identity checks** separates the current catalog, parser evidence and labeled comparisons. All counts are part of the existing read-only health response.

## Retained listings

One latest observation per listing supplies its parser version and field confidence bands. The numerator is the number of active decisions linked to a canonical product. Automatic GTIN or MPN links and manual links are separate. A dismissal is an explicit operator decision without a link. Ambiguities include unconfirmed aliases, changed operator evidence and unknown decision codes. Vetoes include invalid codes, conflicting identifiers, mixed offers and changed or incompatible variants. Unmatched includes insufficient evidence or no decision. A missing decision is outside the review queue until backfill.

The open count overlaps those outcome buckets and follows the [catalog review](CATALOG.md) definition. A kit with a changed hardware revision remains available for review. The dashboard never changes a decision. A parser version identifies the current observation, even if a manual correction was made earlier. The ledger does not record a distinct matching model version. Scores count fields, including multiple fields on the same listing. They cannot establish match accuracy.

## Labeled evidence

The pinned [PC-85 controls](PC-85.md) measure generated pairs only. Their revision and parser identify the tested rules. Reversing source order switches between two replays of the same pairs. Never add those populations. Precision divides correctly linked positives by linked pairs with known labels. Recall divides correctly linked positives by all known positives, including positives held for review. A false split is an explicit separate decision on a positive. Abstention includes all pairs sent to review. An unsupported join has insufficient label evidence. Groups lacking either outcome display sample sizes only.

Real-world accuracy stays unmeasured until PC-131 supplies reviewed, independent holdout evidence. No synthetic row, identifier or trial product enters operator inventory. This snapshot is historical and is never silently relabeled as a new model evaluation.

To reproduce, use the following commands from the server package. Run the PC-85 CLI on revision `7804823aa65ac996a707529a6f7487b7fac6723e` and use the reduction script from this release. Compare its output byte for byte with `src/inventory/link-control.json`.

```sh
node --import tsx bench/identity/cli.ts > /tmp/pc85-trial.json
node bench/link-summary.mjs 7804823aa65ac996a707529a6f7487b7fac6723e 4 < /tmp/pc85-trial.json
node --import tsx --test test/link-quality.test.ts
```

Reverting this read-only change removes the extra panel and response fields. There are no schema or collection changes.
