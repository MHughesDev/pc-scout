# Source research register

This local audit separates [registered provider IDs](providers.json) from [publication families and research leads](publications.json). Nothing here enables a route, contacts a provider, schedules a check or writes inventory. No secrets, individual observations or personal data are required.

From the repository root, using the pinned dependencies, run

```sh
node --test research/sources/register.test.mjs
node scripts/source-register.mjs --as-of=2027-01-01
pnpm --silent sources:check --json | node scripts/source-register.mjs --doctor-stdin --json
```

For the last command use a fresh checkout in fixture mode without configured grants or keys. Never supply a targeted or live diagnostic. Only the last command compares the dated snapshot against current configuration. A mismatch exits 1 and reports missing IDs, changed statuses and the number of unreviewed IDs. Review legitimate differences individually. Input errors exit 2. The plain report lists the ranked candidates. The JSON report also expands the groups into per-ID blockers and next actions. All dates are UTC.

## Registry comparison

On January 1, 2027, Main `741bd3d` yielded an exact offline match for 179 unique IDs. The groups reference the [acquisition review](../../docs/ACQUISITION.md), [provider guide](../../docs/PROVIDERS.md), [retailer review](../../docs/SOURCE_VERIFICATION.md) and related source-specific documentation. `reviewed` dates this reconciliation. Publisher checks recorded in the linked documents may be older.

| State | IDs | Interpretation |
|---|---:|---|
| needs_grant | 60 | The 59 earlier retail profiles plus Little Bird Australia. Its previous temporary check did not establish recurring rights. |
| needs_credentials | 27 | Accounts, scope or required settings absent |
| fixture_only | 34 | No live implementation |
| disabled | 35 | Restricted, retired or paid placeholder |
| file_only | 22 | Parser bindings requiring separate permitted input |
| unprobed | 1 | OzBargain, subject to personal use limitations |

These are registered IDs. Regional variants and city entries can share one publisher. The register measured no new stock, products or prices.

## Research decisions

The January 1 review identified 32 previously integrated publication origins in the comparison set, 12 additional leads across six families and two alternate distributions. These are **publication identities**. They can overlap in hardware, sellers, observed dates or publisher ownership. For example the CostInflation combined edition already overlaps individual panels. Its distinct release does not justify adding all its prices again.

The [DDR5 dataset card](https://huggingface.co/datasets/iBlessi/ddr5-ram-price-observations-2026) credits the [existing TechFuel HQ series](https://techfuelhq.com/data/ram-price-index/). The [Zenodo version](https://doi.org/10.5281/zenodo.24810813) is an archive of [Compute Comparison](https://computecomparison.com/dataset/). These alternate distributions receive no additional rank. Different versions may still contain corrections. Inspect publisher lineage before entering a candidate. The validator detects repeated canonical URLs and explicitly declared copies, and cannot infer the origins of arbitrary third-party files.

Each lead includes the original distribution, publisher, evidence URL, example unit or schema, proposed method, attribution, local review window and next action. Samples come from publisher documentation. No full datasets were downloaded for this review. Recheck the source and access policy independently before any use. A repo license alone cannot resolve separate upstream rights. A null or unsupported license, missing rights evidence or ambiguous owner puts a candidate on hold. Six leads have such gaps. The other six still require scope confirmation. No record grants approval.

Ranks follow the array order. Prioritize distinct US hardware dates, then missing technical data with manufacturer or aggregate provenance. Use likely incremental coverage and reliability along with implementation effort and operating burden. Low cost reflects estimated retrieval and processing work on a public distribution. License fees and actual acquisition yields remain unknown unless separately established. Review all records again by February 1, 2027. This is PC Scout's internal review deadline, independent of external license conditions. Expiry is exclusive and applies to the discovery assessment only.

- For PC-118, inspect [GPU snapshots](https://github.com/HardwareDealsCo/gpu-deals) and the free subset of [Happy Endpoint](https://huggingface.co/datasets/happyendpoint/us-retail-price-history-8-categories). Verify era, currency, quantity, dated item keys and allowed scope first. The latter's 5,930 daily prices span eight categories. Only qualifying hardware is relevant.
- Hold [RAM snapshots](https://github.com/HardwareDealsCo/ram-deals) pending clarification of the research wording. [Frame Foundry](https://framefoundrypc.com/data-license) requires written permission for inclusion.
- Keep [procurement lines](https://data.ca.gov/@california-department-of-general-services/purchase-order-data), [reseller rosters](https://data.ny.gov/en/Government-Finance/Master-Contract-Value-Added-Resellers-VAR-Report/cjqa-a3p4), rental statistics, support tables, hardware summaries and benchmark results separate from retail observations and verified sales.

When moving an accepted lead to the integrated section, retain its original URL, alternate distributions and ID. Add a release-specific audit with the reviewed edition, permission boundaries, transformations, reconciliation and replay evidence. Re-run the comparison and update the dated tests and counts together.
