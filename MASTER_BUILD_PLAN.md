# PC Scout master build plan

PC Scout should be able to explain every price it shows. A shopper should be able to open the source, see when it was checked, distinguish an asking price from a bid, and tell which costs and hardware details remain unknown.

This is the execution plan. [Search design](docs/SPEC.md) and [source research](docs/PROVIDERS.md) describe intent and candidates. Use runtime evidence and merged milestone PRs to judge delivery. The README status at the original baseline overstated live readiness.

## Starting point · Main at 57a039e

The repository already has a TypeScript search engine, shared parser, provider registry, Fastify event stream and React results. Preserve these boundaries. The initial review used code inspection, generated examples and mocked HTTP. It did not verify external endpoints.

| Evidence | Consequence |
| --- | --- |
| 129 registrations include cities and regions. 54 have a fetch function, including three sample stores. 73 enabled entries lack a fetcher. Two paid entries are off. | Count usable returned offers separately from definitions, attempts and successful HTTP requests. |
| Only the first 24 eligible definitions are planned by default. Ten require credentials. Nine Reddit sources omit structured price and lose every row. | Credentials and empty results can crowd out useful providers. |
| Live Newegg generated 35 fictitious rows offline. Probes can report success on simulated or empty data. | Synthetic observations must never enter live comparisons or history. |
| With a $200 cap, two input prices of $150 and $390 produced three displayed rows. The cheaper one appeared twice. | A completed search needs one authoritative result set. |
| The parser turned $1,200 into $1.20. An eBay auction became a fixed price with no shipping or end time. A four-module request accepted a two-module kit. | Both rankings and purchase decisions can be wrong. |
| Sessions expire after ten minutes. HTTP caches, exchange rates and average prices are volatile. There is no durable inventory, price series or automated regression suite. | Treat a session as delivery infrastructure. Keep a separate record of observations. |

## Data design

1. **Source and run.** Identify a provider, region, adapter version, access terms, configured capabilities and actual state. A run has an ID, mode, clock, budget and outcome per provider. Record pages, counts, rejects, duration, and reason codes. Credentials, headers, query secrets and raw errors stay out of storage.
2. **Offer and observation.** Scope an offer by provider and external listing ID. Preserve its individual price, condition, URL, selling format, quantity, location and seller evidence. Record observations with an explicit time and run ID. Replaying one run cannot add a second price point. Keep original amounts and currency, including distinct item, current bid, buy-now, shipping and known fees. Unknown shipping is different from free. Never overwrite a newer observation with an older replay.
3. **Product and identity.** Link offers to canonical hardware with GTIN, MPN, region, revision, variant and parsed attributes. A shared SKU describes a product. Only stronger evidence can establish a duplicate physical listing. Never discard individual sellers or their histories during grouping.
4. **Provenance and quality.** Keep extraction source, confidence, units, parser revision and omissions. Track stock, observed time, last successful check and provider freshness separately. A failed request or a missing search hit cannot prove an item sold. Retain bounded, permitted evidence only. Protect user searches and omit unnecessary personal details.
5. **Serving.** The engine streams progress, then produces one filtered result set. Historical reads expose observation time and original currency. Offline history must be visibly historical. Aggregate equivalent offers only, separating condition, geography, pack size, auctions, fees and time windows. Report sample size and uncertainty with estimates.

Start with local SQLite and versioned migrations for a single server. Put SQL behind a repository boundary. Use transactions and indexed, bounded reads. Reassess a managed database and queue after measuring write contention, ingestion latency and recovery requirements. Default to free sources. Never require paid infrastructure for local use.

## Delivery contract

- One milestone per PR into `Main`. Each numbered item within a milestone is a separate task commit, prefixed with its milestone and task ID, for example `PC-04.2`. Preserve task commits when merging. PR numbers are assigned by GitHub.
- Start from current Main, announce ownership, inspect active PRs for overlaps, and name branches `codex/pc-NN-topic`. Independent milestones may proceed in parallel. Recheck dependencies and the combined result before merging.
- Include regression cases with the affected behavior, document environmental requirements, and specify what was tested with real input, saved input, mocks or generated data. Never infer live coverage from fixtures. Use small, authorized probes only, respect terms, robots policies, limits and credentials. No purchases, bids, paid calls or access-wall workarounds.
- A milestone is complete when its acceptance check passes and its PR is merged. Record evidence and remaining limitations in the PR. Use the [merged milestone log](https://github.com/MHughesDev/pc-scout/pulls?q=is%3Apr+is%3Amerged+PC-) as the completion record. Update this plan if the contract or scope changes.

## Wave 1 · Trustworthy collection

### PC-01 · Source eligibility and diagnostics
Depends on PC-00 (this plan).

1. Derive live capability from executable adapters, isolate fixture mode, disable sample endpoints, and refuse unsupported live searches.
2. Report actual readiness, missing configuration, empty results and usable normalized rows through diagnostics. Add offline regression tests and reconcile source documentation.

Accept when no unsupported source produces synthetic rows in live mode and a successful empty response cannot masquerade as a usable feed.

### PC-02 · Price and hardware correctness
Depends on PC-00.

1. Correct international price parsing, currency ambiguity, impossible amounts and unknown shipping handling. Cover thousands separators and decimal forms.
2. Repair memory kit extraction and filtering, distinguish RAM, VRAM and multi-drive capacities, and cover incompatible or missing attributes.
3. Guard comparisons against incompatible specs, currencies and prices. Add focused fixtures and regression tests.

Accept when the original price, two-versus-four-module and mixed NVMe/HDD examples behave correctly, and incomparable prices cannot win cheapest sorting.

### PC-03 · Authoritative results and search controls
Depends on PC-00.

1. Separate preliminary provider batches from the final ranked, limited, grouped result set. Reconcile by ID, including zero matches, late clients and grouping off.
2. Connect the web form to meaningful parts filters, show demo mode, auction facts and known costs, and surface alternate source links.
3. Cover the two-item price cap, event ordering, cancellation or transport failure, and completion counts with automated tests.

Accept when the $150 item appears exactly once under a $200 limit, the $390 item disappears, and final counts match visible groups.

### PC-04 · Durable observation ledger
Depends on PC-00. Coordinate the search ID and event contract with PC-03.

1. Add local SQLite schema, migrations, unique offer identities, run records, source outcomes, immutable price observations and indexed reads.
2. Connect server searches to transactional live writes. Exclude fixtures and unsafe rows. Record failures explicitly without losing the search. Provide bounded history and inventory reads.
3. Verify reopen, repeat delivery, out-of-order observations, rollback and segregation. Document backup, storage path and operation.

Accept when a live-mode mock observed twice survives restart with one offer and two observations, a replay adds nothing, and demo runs add nothing.

### PC-05 · Marketplace and community ingestion
Depends on PC-01.

1. Implement eBay token management, distinct marketplace selection, appropriate search parameters, and bid, buy-now, end, seller and shipping mappings.
2. Extract explicit community asking prices conservatively and reject wanted-only, ambiguous and unpriced posts. Record source-specific pitfalls.
3. Add mocked provider contracts and document remaining access requirements and any unverified regions.

Accept when an auction survives mapping with a real deadline, a fixed listing stays fixed, and a clearly priced sale can pass normalization.

### PC-06 · Coverage, pagination and fair scheduling
Depends on PC-01 and PC-03.

1. Separate provider count from worker concurrency, prioritize configured sources, expose skipped reasons and enforce a shared deadline including queued work.
2. Follow supported page cursors within limits, retain partial pages, deduplicate page overlaps and stop repeated cursors.
3. Measure coverage by distinct hosts and usable offers. Test a catalog larger than 24, late pages, retries and expired budgets.

Accept when every eligible provider is accounted for, late sources can run, and no unbounded crawl or repeat page inflates counts.

## Wave 2 · Searchable historical data

### PC-07 · Inventory and price-history interface
Depends on PC-03 and PC-04.

1. Add an inventory view with source, condition, text and observation-time filters plus pagination.
2. Show an offer timeline with original currency, bid versus fixed price, shipping certainty and last observation. Link to the seller.
3. Test restart, empty states, missing data, stale entries and request races.

Accept when previously observed offers can be inspected after a restart without making another provider request.

### PC-08 · Data quality and rejection accounting
Depends on PC-04 and PC-06.

1. Count requests, pages, raw rows, valid offers, exclusions, rejected records and duplicates at their respective boundaries.
2. Store bounded reason codes for bad currency, missing identifier, parse drift, unavailable stock and unsupported layouts. Redact payloads.
3. Publish provider quality summaries with denominators, observation windows, last success and trends.

Accept when a controlled run reconciles all input rows to outcomes and an empty response differs from an extraction failure.

### PC-09 · Listing lifecycle and retention
Depends on PC-04 and PC-08.

1. Model first seen, last seen, verified active, stale, ended, unavailable, removed and unknown with evidence and region-specific freshness.
2. Add retention and deletion jobs, bounded compaction, backups, restore rehearsal and deletion propagation.
3. Test interrupted jobs, stale clocks, expired auctions, provider outages and successful reappearance.

Accept when an outage cannot mark inventory sold and a restored backup reproduces current offers and retained history.

### PC-10 · Saved searches and scheduled collection
Depends on PC-06 and PC-09.

1. Persist versioned, validated user filters and schedules with local ownership and explicit opt-in.
2. Add a restartable worker with leases, jitter, per-source budgets, checkpoints and idempotent retry.
3. Test missed windows, overlapping runs, cancellation, offline recovery and global request caps.

Accept when a saved query can collect hourly without duplicate observations or parallel duplicate jobs.

### PC-11 · Price changes and auction alerts
Depends on PC-05 and PC-10.

1. Detect new offers, legitimate price drops, deadlines and stock returns using comparable observations.
2. Implement a durable local inbox, quiet hours, cooldown and deduplication. External notifications require explicit configuration.
3. Test clock changes, relists, cancellations, bid increases and repeat delivery.

Accept when each qualifying change generates one local alert and a stale or withdrawn offer never triggers a purchase suggestion.

## Wave 3 · Product identity and comparisons

### PC-12 · Canonical product catalog
Depends on PC-02 and PC-04.

1. Store manufacturer, model, product identifiers, revision, region, pack size and variant with reversible mappings.
2. Attach verified specification sources, licenses, timestamps, conflicting values and field confidence. Seed versioned CPU and GPU tables.
3. Build a review queue for ambiguous aliases and tests for visually similar SKUs.

Accept when two sellers can share a product without collapsing their distinct offers and a mistaken mapping can be reversed.

### PC-13 · Reliable cross-listing groups
Depends on PC-12.

1. Separate same product, same seller listing and possible repost. Use stable IDs, canonical URLs and conflicting-spec vetoes.
2. Evaluate candidate blocking, similarity thresholds and transitive merges on labeled positive and negative pairs.
3. Expose match explanations, all source prices and reversible ungrouping.

Accept when distinct kits, conditions, sellers and variants survive and an exact repost links to both source observations.

### PC-14 · Delivered cost and historical valuation
Depends on PC-09 and PC-12.

1. Store dated FX snapshots with source and staleness. Model destination, shipping range, fees, known tax, duty, quantity and currency precision separately.
2. Calculate comparable price distributions by region, condition, variant and time. Keep asking, bid and verified sale prices distinct.
3. Show median, spread, sample size, exclusions and uncertainty. Test sparse markets, corrupted prices and duplicate-heavy inputs.

Accept when the cheapest known delivered offer is reproducible from stored inputs and incomplete totals are clearly marked.

### PC-15 · Hardware compatibility and filter coverage
Depends on PC-02 and PC-12.

1. Complete typed facets and extraction coverage across all 31 categories, including memory profile, voltage, ECC, rank, form factor and kit layout.
2. Model socket, chipset, firmware, memory support, slot availability, power connectors and clearance with supporting evidence.
3. Render supported filters from the schema, retain unknowns explicitly and test positive, negative and insufficient-evidence combinations.

Accept when compatibility reasons are traceable and an unknown part cannot be labeled compatible without evidence.

## Wave 4 · Source expansion and operational readiness

### PC-16 · Storefront and retailer verification
Depends on PC-06 and PC-08.

1. Audit Shopify, WooCommerce, Best Buy, JSON-LD and sitemap sources for permission, working discovery and regional pricing.
2. Capture distinct variants, stock, identifiers, product links, discounts and shipping where published. Prioritize verified US PC and memory retailers.
3. Add permitted response fixtures and an opt-in health check with last verification date. Retire invalid endpoints.

Accept each source only with a reproducible normalized listing and a separately reported live validation result.

### PC-17 · Classifieds, refurb, surplus and auctions
Depends on PC-05, PC-06 and PC-08.

1. Validate feed availability by city, region, category and language. Prioritize nearby pickup coverage where permitted.
2. Implement approved auction, refurbisher and liquidation connectors with lot size, premiums, pickup restrictions, faults and warranty terms.
3. Track unavailable or restricted sources explicitly, publish coverage gaps and test multi-item lots and nonworking units.

Accept when a lot price cannot be presented as a single-unit offer and expired auctions are distinguishable from current inventory.

### PC-18 · Reproducible delivery and scale
Depends on PC-04 and PC-08. Introduce test automation earlier whenever feasible.

1. Automate install, typecheck, offline tests, production build and migration checks on clean environments.
2. Measure database growth, writer latency, event memory, first result, time to completion and indexing at increasing volumes.
3. Exercise recovery, access controls, request limits and multi-user isolation before exposing private history or enabling remote hosting.

Accept when a fresh checkout has reproducible checks, documented limits and a tested recovery path.

### PC-19 · Benchmarks and performance per cost
Depends on PC-12, PC-14 and PC-15.

1. Import licensed benchmark observations with workload, version, configuration and sample provenance.
2. Join comparable SKUs and whole systems, separate measured results from estimates, and expose confidence.
3. Build the Benchmarks view and performance-per-cost comparisons across compatible workloads and currencies.

Accept when every displayed performance comparison links back to a compatible test and dated price observation.

## Wave 5 · Useful data on a fresh install

### PC-20 · Public component price history
Depends on PC-07 and PC-08.

1. Package attributed, licensed US component history. Preserve gaps, source dates, part identifiers and retail channels. Reject conflicting duplicates.
2. Provide a searchable read-only API and an explicit keyless refresh with bounded requests, validation and rollback on failure.
3. Build a market view with date-aware filtering and history. Test real release counts, provenance, gaps and common hardware queries.

Accept when a fresh install can find observed prices and trace each to a dated release without credentials, demo generation or writing live observations.

### PC-21 · Public surplus bid archive
Depends on PC-17.

1. Select dated computer lots with bid evidence from a permitted public archive. Validate the source and license.
2. Provide a reproducible offline snapshot and a bounded, opt-in refresh.
3. Show bid history with lot quantities and source links. Test rejection of starting asks without bids and prevent promotion to live or confirmed-sale data.

Accept when a user can inspect real closed equipment lots with provenance, with no implied sale or per-unit cost.

### PC-22 · Source activation and diagnostics
Depends on PC-08, PC-16 and PC-17.

1. Reconcile provider configuration, credential gaps and eligible live adapters with what the app displays.
2. Surface connection readiness and a safe path to useful data when no live sources are configured.
3. Test missing authorization, scoped access and activation failure. Keep publication, history access and live verification distinct.

Accept when someone with no credentials can see exactly what is usable, what needs configuration and what has returned live offers.

### PC-23 · Explicit UK price lookup
Depends on PC-16.

1. Check the local mode and require consent before submitting a part query.
2. Validate GBP amounts, stock, timestamps, product links and attribution. Bound the response and request rate.
3. Test failures and keep the experimental view separate from inventory, alerts and live provider coverage.

Accept the experimental path with offline tests. Confirm a permitted live response and retailer destinations before counting working coverage.

### PC-24 · Retain licensed retailer exports
Depends on PC-16 and the persistent inventory.

1. Accept explicitly authorized, dated local files for supported retailer profiles.
2. Store attributable observations with repeat-safe identities and validation. Preserve separation from network search evidence.
3. Test bad inputs, replay, restart and operating instructions with synthetic files.

Accept when an authorized file survives restart and a repeated import cannot create duplicate observations or a verified live result.

### PC-25 · Test first launch through the browser
Depends on PC-11 and PC-19 through PC-22.

1. Start the built site and local API using a temporary browser profile, bundled data and a disposable database.
2. Exercise a dated memory kit, source diagnostics, auction lots, benchmarks, a paused search and alert persistence in Chrome.
3. Run the checks in Linux CI and document local reproduction without adding a browser requirement for unit tests.

Accept when the production bundle displays real archived evidence and saves a local alert rule without scheduling collection, contacting merchants or writing user data.

### PC-26 · Match search filters to source evidence
Depends on PC-10, PC-17 and PC-22.

1. Share listing-format and evidence checks between live planning, the saved-search API and the form.
2. Explain GSA whole-lot and closing-date limits. Preserve compatible providers in existing schedules.
3. Test filter combinations, saved searches and browser choices without contacting sellers.

Accept when incompatible providers take no live request slot, and a whole-lot search without an hourly cutoff can include GSA.

## Release checks

For a realistic first release, run a saved DDR5 2×16 GB desktop memory search, a whole PC search with a discrete GPU and mixed drives, and a damaged-machine auction search. Verify source links, regional prices, module counts, shipping, deadline, duplicate grouping, retained history and stale behavior. Reconcile the final UI with the engine and the observation ledger. Publish actual coverage, latency, missing-field rates and exclusions alongside the release. Keep unverified endpoints out of claims about working live coverage.
