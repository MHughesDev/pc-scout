# Provider freshness audit

Open **Data health → Collection → Provider freshness**. Pick a provider with retained listings. Refresh measures to re-evaluate the local snapshot. The report is part of `GET /api/collection/health` and shares its read transaction, cutoff and worker deadline. It starts no searches.

## Verification targets

Use [freshness settings](LIFECYCLE.md) to set a target. For example `PC_SCOUT_FRESHNESS_MINUTES=@shop=5,US=10` gives shop five minutes, other US listings ten minutes and other markets no compliance target. Fallback visibility windows never imply operator commitments. The `targets` map counts eligible listings per window in minutes.

Each retained listing enters one bucket based on its latest observation. File imports, invalid clocks, inactive or wanted listings and missing targets are excluded in that order. Inactive means the current lifecycle establishes an elapsed deadline, removal or unavailability. A stale signal is overdue even when a previously reported outage or stock change remains unresolved.

- **Compliant** requires current verified active stock under the inventory policy. A search starting exactly one window ago is overdue.
- **Overdue** counts listings past their window.
- **Inconclusive** counts remaining eligible listings without active verification. A partial scan, unmeasured request or missing stock signal cannot renew verification. Cache hits withhold new observations and leave the previous evidence to age.
- The denominator includes all three outcomes across the complete current inventory. An empty denominator yields no rate. This measures evidence against a configured window. It cannot establish market coverage or future availability.

## Independent clocks

`providers[].ageBreakdown` measures the newest 128 retained listings per provider in descending observation time and offer ID, with an overall cap of 8,192. This recency-biased sample is for diagnosis. Check sampled and omitted counts before comparing providers. The overall observation ages and provider verification counts always cover the full scan.

Each sampled listing contributes at most once per clock. Durations are milliseconds from the report cutoff. The mean averages valid ages, the median averages the central pair for even samples and P95 selects rank ⌈0.95 × n⌉ in ascending order. Missing, future and invalid readings are excluded for each clock. No support yields null. File imports contribute only observation and publication ages in their separate provider namespace.

| Clock | Evidence |
| --- | --- |
| Observation | Capture time of the current observation |
| Publication | Dated posting at or before the capture, when supplied |
| Collection | Completion of the run that captured the listing, including incomplete reads, independent of local save time |
| Verification | Most recent trustworthy network read, even if the source omitted stock |
| Stock signal | Most recent verified availability, unavailability or removal |
| Price change | Most recent verified change within a comparable ask, bid or buy-now series |
| Availability change | Most recent verified change between stock states |

The audit reads up to 32 observations per listing plus one tie check with the [timeline](INVENTORY.md) rules. Counts identify depth, time ties and series boundaries. Missing evidence is never a claim that no change occurred. A retained past verification does not grant current eligibility.

Run `cd apps/server && node --import tsx --test test/age-breakdown.test.ts` for generated, offline checks of the exact counts and a separate empirical quantile calculation. No schema change is required. Reverting this feature removes the display and aggregate response fields without changing inventory.
