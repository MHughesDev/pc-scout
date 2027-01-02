# PC Scout master build plan

PC Scout should be able to explain every price it shows. A shopper should be able to open the source, see when it was checked, distinguish an asking price from a bid, and tell which costs and hardware details remain unknown.

This is the execution plan. [Search design](docs/SPEC.md) and [source research](docs/PROVIDERS.md) describe intent and candidates. Use runtime evidence and merged milestone PRs to judge delivery. The README status at the original baseline overstated live readiness.

## Data acquisition · PC-172 through PC-204

Prioritize real data entering PC Scout through publisher APIs, approved supplier webhooks and permitted bulk feeds. [API and webhook delivery](docs/plan/AGGREGATION.md) covers supplier and release work. Each of its **33 milestones and 99 tasks** includes ownership, prerequisites, tests and evidence. The previous 100 milestones have merged implementations or decisions at `b62451a`. Their open acceptance requirements carry forward. The older planning snapshots below explain prior scope.

| Stage | IDs | Outcome |
| --- | --- | --- |
| 1 | 172–175 | Accept signed supplier snapshots, automate seven EPA reads, ingest Linux and BSD summaries and keep GPU specs separate from rental rates. |
| 2 | 176–186 | Reconcile push and pull, verify US retail and auction sources, expand international coverage, prioritize real inventory and restore missing price history. |
| 3 | 187–196 | Operate the private writer, preserve long history, validate manufacturer data, real matching, payments and benchmarks, then measure recovery and growth. |
| 4 | 197–204 | Show the new evidence, isolate hosted users, test full scale, review redistribution and rehearse deployment and reversal. |

Use `node scripts/plan.mjs --stage=1` to list the four independent starting assignments. Use `node scripts/plan.mjs PC-172` for a complete brief. All stages allow parallel work once their specific dependencies are available. Start private host preparation alongside source onboarding. The seven-day private trial and separate 30-day growth window measure different things. Keep the pilot review independent of commercial scale and the offline PC-171 report independent of deployment authority.

| Access to finish | New milestones | Meaning |
| --- | ---: | --- |
| `offline` | 11 | Code and isolated proofs, including the custom receiver. Real supplier activation remains separate. |
| `public` | 4 | Reviewed, permitted publisher editions. |
| `grant` | 7 | Explicit scoped source access. |
| `file` | 6 | Eligible exports, labels or artifact evidence. |
| `host` | 5 | Persistent operation, recovery, scale or release decisions. |

The historical chapters cover 100 milestones and 300 tasks. Including distribution, the combined assignment tool covers 165 milestones and 495 tasks from PC-72 through PC-236, including work already merged. Check the actual PR and evidence before starting.

## AWS website and distribution · PC-205 through PC-236

The [distribution chapter](docs/plan/DISTRIBUTION.md) adds **32 milestones and 96 tasks** alongside the supplier work. [Research and priorities](research/distribution/README.md) cover [84 candidate routes](research/distribution/channels.csv). Build [one responsive customer PWA](docs/CUSTOMER_APP.md) for desktop and mobile on AWS. Bundle the same interface for [Apple App Store and Google Play](research/distribution/STORES.md). One subscription covers web, iOS, Android, Claude Code, Codex and ChatGPT. Plan for StoreKit and Play Billing alongside web billing. Keep pricing and the web payment provider open. Keep the existing collector private.

| Stage | IDs | Outcome |
| --- | --- | --- |
| 5 | 205–209 | Offline research, AWS template, MCP reader, illustrative landing page, client and registry previews. |
| 6 | 210–214 | Identity, payment state, OAuth, reviewed history and paid website. |
| 7 | 215–219 | Staging proof, per-client checks, search and directory reviews behind PC-204. |
| 8 | 220–224 | Test buyer segments, referrals, repeat use, additional clients and cost per renewed subscriber. |
| 9 | 225–230 | Installable PWA, mobile packaging, paid features, cross-platform subscriptions and deletion. |
| 10 | 231–236 | Signing, real devices, store review, further storefronts and channel rollout. |

| Access to finish | Added milestones | Meaning |
| --- | ---: | --- |
| `offline` | 18 | Isolated implementation and tests with synthetic evidence. |
| `file` | 2 | Reviewed rights manifest or aggregate outcome evidence. |
| `grant` | 6 | Publisher, directory and store access. |
| `host` | 6 | Hosted compatibility, launch or pilot observations. |

Run `node scripts/plan.mjs --stage=5` for the opening assignments and `node scripts/plan.mjs PC-210` for the identity brief. Check [preview status](docs/plan/DISTRIBUTION.md#execution-and-status) and prior merges before claiming. Use `node scripts/plan.mjs --stage=9` and `--stage=10` for PWA and store assignments. PC-225–227 can advance independently of active source branches. [AWS configuration](ops/aws/README.md) keeps public entry points disabled. Check PC-198, PC-199, PC-202, PC-203 and PC-204 before enabling any external service. The distribution plan cannot authorize release.

## Historical plan for PC-72 through PC-171

**Planning baseline** · [Main at 504fa0b](https://github.com/MHughesDev/pc-scout/commit/504fa0b7903c1131bf132fd612920483ad2305be), after [PR #81](https://github.com/MHughesDev/pc-scout/pull/81). PC-00 through PC-71 have merged code or plans. Three earlier acceptance gaps stay open below. The next 100 milestones specify 300 task commits. Every new milestone starts **planned**. Check the [live PR list](https://github.com/MHughesDev/pc-scout/pulls), [branches](https://github.com/MHughesDev/pc-scout/branches) and merge evidence before claiming anything. Earlier waves and their original baselines remain below for context.

### Assign an agent

Give each agent a different ID. The four linked chapters are part of this plan. Every row defines one PR, prerequisites, access needed for final acceptance, a write boundary, three numbered commits, tests and measurements. Use the row for its exact scope. IDs are stable, and dependencies can point to higher numbers. For example PC-142 consumes PC-159.

| Workstream | Milestones | PRs | What to deliver |
| --- | --- | ---: | --- |
| [Acquisition](docs/plan/SOURCES.md) | 75–81, 91–93, 103–118 | 26 | Direct US feeds, price and benchmark history, licensed files, non-US variants, comparison sources and provenance |
| [Hardware and pricing](docs/plan/CATALOG.md) | 82–90, 119–136 | 27 | Specifications for all 31 part categories, 19 system types, identity tests, corrections, compatibility, settlement and delivered costs |
| [Continuous operation](docs/plan/OPERATIONS.md) | 72–74, 94–96, 137–152 | 22 | Host setup, schedules, backfills, writes, migrations, pagination, archive recovery and measured capacity |
| [Measurement and release](docs/plan/MEASUREMENT.md) | 97–102, 153–171 | 25 | Data health, source and field drill-downs, shopper journeys, access review and independent release decisions |

From a checkout of Main, use the last command below to generate a complete assignment. Substitute any planned ID. The commands use Node alone, read local Markdown and never claim work. `--json` emits the parsed dependency list for external planning tools.

```sh
node scripts/plan.mjs
node scripts/plan.mjs --first
node --test scripts/plan.test.mjs
node scripts/plan.mjs PC-79
```

Or copy this prompt, replacing `NN` with one number.

> Work autonomously on MHughesDev/pc-scout, branch Main. Own only PC-NN. Read MASTER_BUILD_PLAN.md and your linked workstream chapter. Check dependencies, current Main, all active claims, open and draft PRs and prior merges. If free, immediately create the remote branch codex/pc-NN-claim from Main. If another session owns the work, stop and report the overlap. Implement the three tasks in separate commits with tests and documentation. Follow the access and evidence rules. Run pnpm verify, open one PR, resolve conflicts, recheck the combined result and merge only verified work. Report measured gains, exclusions and outstanding approval or operational gates. No spending, purchases, bids, access bypasses or production deployments.

### First parallel assignments

These 14 offline jobs have no **new** prerequisites at the pinned baseline. Each starts in a different primary file or directory. Paths in the primary write boundary column are relative to `apps/server/` unless prefixed by `root/`. Matching tests and the documentation named in the chapters belong to that job. Begin with the first five if capacity is limited. Pair them with an eligible public data refresh below so engineering and actual acquisition proceed together.

| Assignment | First delivery | Primary write boundary | Enables |
| --- | --- | --- | --- |
| PC-79 | Find missing US price weeks | `src/market/weekly-index/` | 114 and 159 |
| PC-81 | Reconcile all source IDs and rank new publishers | `root/research/sources/`, `root/scripts/source-register.mjs` | 111, 115 and 118 |
| PC-72 | Private host preflight and launch preview | `src/host/preflight.ts` | 73 and 102 |
| PC-82 | Maker and specification field census | `src/components/audit/` | 83, 119 and field coverage |
| PC-85 | Measure false joins and missed identities | `bench/identity/` | 86 and 157 |
| PC-97 | Reconcile the health page independently | `bench/reconcile-health.mjs` | 98, 99 and 102 |
| PC-88 | Audit settlement evidence | `src/valuation/audit/` | 89 and 133 |
| PC-94 | Mixed reader and writer load test | `bench/mixed.mjs` | 95, 143 and 150 |
| PC-96 | Check archive reachability without deletion | `src/inventory/archive-audit.ts` | 146, 147 and 161 |
| PC-100 | Three shopper journeys with frozen clocks | `root/apps/web/scripts/release-scenarios/` | 102 and 164–167 |
| PC-101 | Exercise local access and redaction | `test/private-boundary.test.ts`, `src/access.ts` | 102 and 170 |
| PC-137 | Rehearse schema upgrades | `src/inventory/database.ts`, `extensions.ts` in that directory | 138 and 143 |
| PC-140 | Enforce decoded response limits | `root/packages/providers/src/runtime/http.ts` | Safer transport for eligible routes |
| PC-153 | Audit provider verification ages | `src/inventory/age-breakdown.ts` | 162, 163 and 166 |

Three independent **public release checks** can start in parallel after reviewing current permissions. PC-112 checks regional US pricing, PC-113 checks the federal auction archive and PC-117 checks drive price indices. Each owns a different publication. An unchanged edition is a valid zero gain. Never duplicate a download to generate apparent activity.

### Access and scheduling

| Gate on the row | PRs | What an agent can verify |
| --- | ---: | --- |
| `offline` | 61 | Local contracts, permitted bundled data and isolated rehearsals. Some later tasks require merged capabilities from other rows. |
| `public` | 8 | Check current publisher rights, terms, robots policy, method, attribution, limits and dated file integrity before any retrieval. |
| `file` | 13 | A permitted supplied file or reviewed label set is required for the actual import or evaluation. Keep restricted material private. |
| `grant` | 12 | Confirm approved account, purpose, region, route, display, comparison, retention scope and free quota before activity. Credentials alone grant no rights. |
| `host` | 6 | A separate private host or trial window and an approved resource budget are required. No deployment is authorized by this plan. |

A gate describes the direct input for that row. Check transitive prerequisites separately. A dependency on PC-50, PC-57 or PC-58 means its **merged interface** is available. The remaining live, capacity and file acceptance still require proof. PC-95 decides whether to pursue PC-149. Record a justified deferral if the trigger is absent. Do not introduce a remote service solely to close a row.

### Claim, integrate and report

1. Inspect current `origin/Main`, local work, remote branches for the exact ID and topic, and open, draft and previously merged PRs. Check touched paths even when IDs differ. `codex/pc-72-plus-complete-plan` is the planning branch only. A branch retained after merge is delivery history. Check its commits and PR before assuming that it is active or safe to reuse.
2. Claim one free ID by **creating** `codex/pc-NN-claim` on GitHub from current Main. Use a create-only operation, never overwrite a competing branch. Check immediately for a competing owner. Announce the assignment and its files. Reserve shared changes in a draft PR as soon as the first task commit exists. Avoid editing this plan for routine status.
3. The listed owner controls its feature files, tests and associated docs. Use new modules where possible. Serialize edits to shared entry points, registry exports, HTTP contracts, navigation, global styling, lockfiles and browser journeys. If another PR has the shared file, coordinate a narrow handoff before touching it. Do not duplicate the wiring in a second registry.
4. Only one open PR should allocate the next migration number. Recheck the latest schema, extension installers and active migration PRs before allocating it. Start with PC-137 when upgrade planning is needed. Test fresh, existing, interrupted and unsupported versions on isolated copies. Include recovery instructions. Keep private inventory and archives untouched.
5. Use `PC-NN.1`, `PC-NN.2` and `PC-NN.3` commit prefixes and preserve commits at merge. Run targeted tests, `pnpm verify` and the relevant browser, migration, Python or scale checks. Fetch the latest Main, reconcile shared changes and recheck the combined tree. Require successful checks on the exact PR head and review the resulting Main revision.
6. Record each PR's dependency evidence, access class, changed files, before/after counts with units, source versions, request budget used, verification commands, failures, rollback steps and next eligible work. Omit private data. A verified offline implementation may merge with an explicitly open external gate. Keep that capability unverified until dated evidence passes. If the sole task needs a missing input, record the blocker and pick a separate unclaimed assignment. Never merge an empty placeholder.

**Completion record.** Use the merged PR and its acceptance evidence. Count unique IDs once, even across follow-up fixes. Report planned, claimed, under review, merged with open acceptance, accepted, blocked and decision-deferred work separately. A dependent agent must check whether it needs just a merged interface or the actual external proof. A failed or partial live run cannot satisfy a proof requirement. Keep publication time, collection time, last verified time and last observed change independent in every data path.

### Sequencing and outcomes

| Objective | Suggested progression and handoffs | Evidence required |
| --- | --- | --- |
| Recover actual earlier dates | 79 → 114 for deep weekly reads. 79 → 159 for the shared calendar. 73 and 159 feed 142. 81 → 115 and 118 for independent releases. | Reopened net-new unique source keys, corrected keys, overlaps, missing periods and replay additions of zero |
| Close PC-50 and establish US coverage | Evaluate 75, 76 and 77 in parallel when authorized. Use 78, 91, 93 and 103 for eligible historical files. Route 138 unifies request budgets. | An authorized continuing US source with a usable scoped ID, successful reopen and a second due check. File rows and temporary trials cannot clear this gate. |
| Operate continuously | 72 → 73 → 74 for private recovery. Combine with 142 for 151. After 151 run 152 and, once exports are ready, 169. | Seven daily reports with a restart, an independent restore and a separate 30-day growth measurement |
| Close PC-58 | 80 with a permitted full Blender ZIP | Eligible additional submissions after sample overlap, interrupted resume, replay and paged API checks |
| Improve identification and pricing | 82 → 83 → 84 alongside 85 → 86 → 87. Use 131 for independent labels. 88 → 89 feeds 90, 133 and 134. | Real sample support, false joins, misses, conflicts, corrections, delivered cost exclusions and independently verified payments |
| Close PC-57 | 94 → 95 for architecture, 137 with 94 → 143 → 144 and 145. 96 and 74 → 147. Combine for 150. | One isolated run with ≥1M products, ≥10M listings and ≥100M observations together, including replay and restore. Separate evidence for any multi-host claim. |
| Demonstrate commercial readiness | 97 → 98 and 99, then measurement and export tasks. 102 for private rehearsal, 168 for authorized shopper journeys and 170 for distribution review. 171 records the decision. | Report synthetic capacity and real retained volumes independently. Count genuinely recurring sources by publisher, region and purpose. No percentage of an unknown market. |

### Ranking future acquisitions

Rank by attributable additions after replay, source reliability, integration effort and ongoing cost. Where a denominator or commercial term is unavailable, use a qualitative estimate and record the unknown. The order below prioritizes immediately usable US data. A confirmed grant can move a high-value route forward.

| Order | Opportunity | Potential gain and reliability | Effort and operating constraints |
| ---: | --- | --- | --- |
| 1 | Licensed publication retention and catch-up | Recurring dated asks and previously missed releases with explicit publication evidence | Low incremental request volume, private disk and uptime required |
| 2 | Public release updates and independent price archives | Potentially many historical points, variable overlap. Published methodology bounds comparison. | Low to medium, permission and edition review per publisher |
| 3 | US marketplace and retail APIs | High potential for product IDs, used stock and current offers. Seller data quality varies. | Medium, grant and quota dependent, commercial fees unknown |
| 4 | Manufacturer, refurbisher and distributor files | High specification and variant value where identifiers persist. Commercial scope varies. | Medium to high, file agreement and reconciliation required |
| 5 | Full benchmark releases | Potentially large workload coverage, no stock signal | Existing importer, eligible ZIP and local computation required |
| 6 | Settlement and procurement evidence | Strong evidence of paid or contracted amounts for a narrower population | High review burden, private records and usage conditions |

### Reproducible opening values

At `504fa0b` the offline registry returned 179 IDs. Of these, 60 needed grants, 27 needed credentials or configuration, 35 were disabled, 34 fixture-only, 22 file-only and one unprobed. The clean ledger had zero canonical products, listings, verified active listings and retained observations. These counts describe the clean installation. Operator databases must be measured separately.

The [prior release reconciliation](docs/RELEASE_MEASUREMENTS.md) counts 102,748 source-specific dated values. Keep the [2,005 model group-days](docs/PRICE_HISTORIES.md) separate, including 15 potential overlaps with daily catalog prices. In the [publication worker](docs/PUBLICATION_WORKER.md), 241 storage rows carry 240 distinct scoped seller item IDs. Neither number increases price volume. Three Australian offers survived a [temporary trial](docs/ACQUISITION.md) and zero were retained. The default offline commands below make no provider requests.

```sh
pnpm --silent sources:check --json
pnpm --silent acquire
pnpm --filter @pc-scout/server exec node --import tsx bench/releases.mjs
```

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

## Wave 6 · Acquire current evidence and keep it usable

Audit of Main at `b2cce4c`, January 1, 2027. The clean environment has 177 entries. Only five pass configuration without local settings (four deal feeds and MercadoLibre Argentina). That count says nothing about permission, freshness, usable prices or US coverage. Another 59 need retail grants, 26 need credentials, 22 accept files only, 34 have only examples and 31 are disabled. The price bundle ends December 27 and the last included federal lot closed November 27. The 68,376 daily lows, 2,278 product IDs, 824 historical lots and 90 benchmark submissions are distinct baselines. Never add those populations to live search counts.

### PC-27 · Current US surplus hardware through BidProwl
Depends on PC-05, PC-10 and PC-26.

1. Connect bounded, opt-in keyword searches to the [documented keyless interface](https://bidprowl.com/developers). Enforce eligible searches, fixed origin, free operations, request limits and attribution.
2. Normalize positive bids with activity, whole-lot semantics, stable links and future deadlines. Reject unsupported prices and ambiguous hardware. Test through search and local history.
3. Document configuration, [usage restrictions](https://bidprowl.com/terms), measured rows and omissions from a narrow live check. No mirroring or bulk distribution.

Accept when a targeted query can produce traceable whole-lot observations without requiring a paid key. Record the live outcome separately from contract tests.

### PC-28 · Fresh observations across repeated searches
Depends on PC-04, PC-08 and PC-10.

1. Separate cached robots policies from cached listings. Respect access failures, delays and redirects for interactive and scheduled requests.
2. Prevent listing cache reuse from advancing last-seen times, overwriting newer prices or creating new observation points.
3. Test warm policies, repeated searches, budget accounting, persistence and quality. Document what constitutes a new observation.

Accept when reusing access rules still allows a fresh response to count and a reused price cannot create fresh history.

### PC-29 · Recover missing price releases automatically
Depends on PC-20.

1. Add an explicit, bounded catch-up command for missing releases at one pinned revision, with partial-progress recovery and a repeatable schedule.
2. Load validated updates without server restarts. Protect newer data from concurrent replacement and expose retention limits.
3. Test gaps, retry, invalid data, reload and idempotence. Reconcile a real pinned release or report its exact access failure.

Accept when a skipped week can be recovered, rerunning is safe and a failed publication leaves the last good prices readable.

### PC-30 · Reconcile the January federal auction release
Depends on PC-21.

1. Validate the January 1 GovAuctions publication against the license, schema and prior lot identities. Keep dated, positive bids only.
2. Make omissions, changes, duplicate references and obsolete refreshes detectable. Test reconciliation and prevent silent historical loss.
3. Update the attributed snapshot, release counts and browser checks. Reproduce the snapshot from the pinned revision.

Accept when older evidence is accounted for and a refresh cannot replace history with a partial or older publication by accident.

### PC-31 · Reproducible provider checks and access audit
Depends on PC-01, PC-08 and PC-22.

1. Fix the diagnostic command collision with pnpm. Provide machine-readable readiness, a single explicit target and actionable, redacted failure categories.
2. Audit the five nominally open adapters against documented access, robots rules and supported inputs. Correct erroneous readiness, stale routes and unsupported claims.
3. Exercise permitted reads, report measured outcomes by stage and document blocks, approval requirements and a repeatable check.

Accept when the documented command works offline and no denied, failed, stale or empty check is reported as a verified source.

### PC-32 · Dated exchange rates for live comparisons
Depends on PC-14.

1. Validate base, source, publication time, precision and conflicts before changing live conversion rates.
2. Recover fresh quotes on restart. Bound staleness and isolate example rates from live comparisons while preserving original prices.
3. Test delayed, future, malformed and conflicting publications, missing rates and offline restarts. Document conversion limits.

Accept when rates rejected from durable history cannot affect live ranking and missing quotes cannot imply a converted bargain.

### PC-33 · Connect offers to dated reference products
Depends on PC-12 and PC-20.

1. Index historical part numbers and validated GTINs with maker, variant and pack evidence. Detect collisions and conflicting identifiers.
2. Show exact reference matches with dates, channels and links while keeping review cases and incomparable prices separate.
3. Measure identifier coverage and ambiguous matches on the licensed archive. Test similar kits and revised models.

Accept when an exact product match is reproducible and a title resemblance cannot attach a historical price to a different variant.

### PC-34 · More sources for current fixed prices
Depends on PC-16, PC-24 and PC-31.

1. Review documented public feeds and scoped merchant routes for current components, prioritizing US memory, storage and GPUs. Record update cadence and allowed uses.
2. Connect eligible sources with stock, seller, variant and price evidence. Keep lookup-only results outside history where access requires it.
3. Exercise one permitted route end to end with counts, a dated check and follow-up freshness criteria. Document any permissions still missing.

Accept each route only with usable current results, reproducible source attribution and explicit limits. A candidate list alone does not satisfy this milestone.

## Wave 7 · Keep collecting between visits

The January 1 checks produced narrow live auction matches, working single-use price lookups and an intact public price archive. A lookup is not a license to run a collector. Prioritize unattended operation on permitted routes and make gaps visible. Preserve the delivery contract above.

### PC-35 · Automatic public price updates
Depends on PC-29.

1. Add a separately enabled, bounded periodic catch-up to the live server. Keep it off in fixtures, on a default install and in tests.
2. Coordinate local processes, persist last attempt, progress and failure status, and recover after interruption without overlapping downloads.
3. Surface recent status without exposing file paths. Test restarts, conflicting workers, failures, retry and shutdown. Document operation.

Accept when a scheduled public release can reach a running Market view and an outage preserves history without a retry storm.

### PC-36 · Expand the public benchmark sample
Depends on PC-19.

1. Build a reproducible, size-bounded extractor for a dated CC0 Blender release. Minimize stored fields and isolate reports from pricing.
2. Expand the linked CPU and GPU sample using real submissions with explicit selection rules, retaining earlier valid samples. Keep the browser responsive.
3. Test provenance, duplicate handling, malformed submissions and interpretation limits. Publish measured counts and a repeatable check.

Accept when an operator can reproduce linked submissions without copying machine details or treating unmatched hardware as a price comparison.

### PC-37 · Run saved collection independently of the web server
Depends on PC-10, PC-28 and PC-32.

1. Expose a bounded command that runs due, already authorized searches against a named persistent local database. Keep existing live and scheduling gates, limits, leases, checkpoints and cancellation.
2. Report work and outstanding problems without printing saved terms, credentials or listings. Avoid serving HTTP or starting other background downloads.
3. Test no consent, restart, concurrent workers, budgets and graceful stop. Document OS scheduling and run a controlled rehearsal.

Accept when a local scheduled task can collect while the web server is down and overlapping processes cannot manufacture a duplicate observation.

### PC-38 · Diagnose missing live coverage
Depends on PC-22 and PC-28.

1. Expose last attempt, last successful network match and recent outcome per source from persisted evidence. Keep imports, cache replays, empty reads and partial scans distinct.
2. Explain stale or missing results and practical next steps in Sources, separate from grant status. Bound reads and avoid exposing search details.
3. Test age boundaries, outages after success, restart and unconfigured sources. Document measurement windows and limitations.

Accept when a user can tell whether a configured provider is returning useful data, when it last did so and why a recent run did not qualify.

## Wave 8 · Daily US component prices

On January 1, 2027 a public [TechFuelHQ catalog](https://techfuelhq.com/data/pc-parts-deal-finder/) download contained 210 distinct Newegg item codes and manufacturer part numbers. The publisher permits reuse of that CSV with attribution under CC BY 4.0. Its January deposit contains DDR4 in the DDR5 group and SATA drives in the NVMe group. Do not infer subtypes, retailer verification or live stock from those labels. A separate [1TB.us dataset](https://1tb.us/data/) advertises daily RAM and storage history, but its robots request returned HTTP 403 with a Cloudflare challenge. No automated download of that dataset was attempted.

### PC-39 · Collect, retain and compare the licensed US daily catalog
Depends on PC-29, PC-31 and PC-35.

1. Validate the dated release, license, checksum, item identity, links and USD amounts. Bundle a verified, attributed snapshot and test against malformed or inconsistent publications.
2. Provide a bounded refresh command compatible with local scheduling. Preserve daily snapshots, handle concurrent or interrupted runs, and protect previous observations from replay or conflicting data. Do not contact merchant pages.
3. Show searchable dated items, store links, exact model history and evidence limits in Market. Keep this source separate from multi-store daily lows, paid orders, live stock and provider counters. Test the API, user interface and restart path. Report measured coverage and remaining gaps.

Accept when an operator can reproduce the January sample, look up a specific kit, retain later daily prices without duplicate observations and still browse history during an outage. Show the capture date and credit the publisher. Use only the published data route under its access rules.

## Wave 9 · Measure usable evidence and add independent sources

[January 1 audit at 629ae38](docs/DATA_AUDIT.md) reproduces 388 passing tests, 178 registrations, 68,376 priced days on 2,278 references, 209 daily asks, 968 historical lots and 2,000 public tests. The delivery contract above applies to every row below. **Each row is one PR. Columns 1 and 2 are individual task commits** with additional numbered commits for tests or integration as needed. Include reproduction commands, before/after measures, tests of rejection and recovery, and evidence of permission. Count no pilot or pending work as delivered.

Parallel starts after this plan merges are PC-40 (historical prices), PC-41 (certification reference), PC-42 (collection) and PC-43 (measurement). Coordinate tab and route registration. PC-43 can start independently, then verify against PC-42. Serialize Market UI changes in 40, 44 and 45. Auction and identity changes can proceed independently.

| PR and prerequisites | 1 · Evidence / storage | 2 · Serving / verification | Acceptance |
|---|---|---|---|
| PC-40 · US regional history · 20, 31 | Pin the public CostInflation price files including overlapping storage history, enforce license, units, calendar, currency and collision policy. | Search DDR5, SSD and HDD by source evidence and location, expose sample dates and omissions. | Reconcile every input into accepted, duplicate or excluded. Report label and region counts separately. Repeated geographic prices never become distinct sellers. |
| PC-41 · ENERGY STAR references · 15 | Import bounded EPA model and technical fields with source ID, attribution, dates and integrity checks. | Search and page locally, measure field population and flag conflicting or multi-value codes. | Reproduce at least one publication and its missing-field denominators. No family or certification automatically becomes a SKU or offer. |
| PC-42 · Evidence for current stock · 28, 38 | Apply provider freshness targets and reject incomplete or cached verification consistently. | Align UI, alerts and valuation with the ledger and test time boundaries, upstream cache signals, partial reads and restart. | No partial or reused response can qualify as newly verified stock. A policy cache alone cannot suppress a fresh listing. |
| PC-43 · Data health dashboard · 08, 12, 38 | Measure the local ledger, observation growth, active links, current prices, freshness distribution, failures and quality rates with explicit denominators. | Add a read-only dashboard with trends, provider × category matrix, fields by category, region, brand, gaps and drill-downs. | Fixtures never enter real totals. Empty and unmeasured differ. Assert controlled counts through API and UI and document sample limits and unavailable telemetry. |
| PC-44 · Pricify depth · 20, 29, 40 | Recover dated prior closes and available physical-shop counts. Keep publication and correction lineage. | Expose history gaps and price context with attribution and comparable identity checks. | Reconcile all 12 weeks, count overlapping, revised and newly covered cells separately, never overwrite original prices. |
| PC-45 · Storage and RAM history · 39, 40 | Check 1TB.us policy, license and dates. Ingest the CC BY snapshot archive with explicit store, pack and price basis. | Add bounded and repeatable refresh and per-store history with attribution. | Account for all source rows. The overlapping current file cannot double count a day. An outage, conflict or license change preserves good history. |
| PC-46 · Federal auction depth · 30 | Reconcile missed hardware classes, usable location and condition fields, and opening-only evidence independently of positive bids. | Expose source and price type in auction filters. Report inclusion changes and test preservation of old evidence. | Every one of the original 968 bids is accounted for. Zero opening-only amounts enter current-bid or sale totals. |
| PC-47 · Identity vetoes · 12, 33 | Preserve single-character revisions, structured lot and pack signals, conflicting GTIN/MPN evidence and variant disagreements. | Exercise cross-provider positives, kits vs modules, bundles, refurb and revisions, report labeled false merges and exclusions. | No ambiguous merge in the labeled veto set. Decisions remain reversible. Publish sample support, no population-wide accuracy claim. |

## Wave 10 · Recover continuously, prove reliability and scale

PC-48 and PC-49 share queue files and run in order. Source work 50, 51, 54, 58 and 59 can proceed in parallel where their listed prerequisites are met. Sequence shared ledger migrations through PC-52, PC-55 and PC-56. Each row below follows the same one-PR, numbered-commit contract.

| PR and prerequisites | 1 · Evidence / storage | 2 · Serving / verification | Acceptance |
|---|---|---|---|
| PC-48 · Recovery and observation clocks · 42 | Isolate malformed jobs, retain publication, capture, last successful verification and price/availability change times independently. | Expose the timeline and test failure, late replays, cache and recovery with a fake clock. | A corrupt due job cannot starve its neighbor. Unchanged observations never advance last change. |
| PC-49 · Adaptive collection · 48 | Budget refreshes by source target, auction deadline and recent change. Resume bounded checkpointed page/backfill work. | Show due vs delayed jobs and test competing processes, downtime, rate limits and fairness. | Two workers cannot commit the same window twice. Deadlines receive priority within caps and cold queries progress. |
| PC-50 · Authorized live breadth · 31, 42 | Review US eBay, GSA, regional retail and distributor grant scopes, variation cursors and permitted rate budgets. | Activate only approved sources, retain stock and fees by variant, document regional and paging loss. | Require a permitted, attributable network observation surviving reopen per counted adapter and zero usage on refused scopes. |
| PC-51 · Component specifications · 41, 47 | Evaluate cited CPU, GPU, chipset, socket and board records, preserve license boundaries, source units and conflicting facts. | Expand the 31-category field report and show compatibility gaps by source. | Show measured population before/after by field. Unknown or disputed evidence never verifies compatibility. |
| PC-52 · Durable measurement rollups · 43, 48 | Persist redacted request-result counters, permitted source-scoped seller keys, job outcomes and consistent daily size snapshots. | Rebuild aggregates after erasure and compare with raw ledger. Show request success, unique known sellers, backlog and storage delta. | Exact agreement after retry, crash, deletion and restore. Uninstrumented history has no inferred successes or sellers. |
| PC-53 · Catalog automation · 39, 45, 49 | Coordinate licensed daily snapshot updates with consent, leases, retry-after, publication checks and missing-day manifests. | Show next check, prior successful verification, available backfills and irreversible holes. | Missed snapshots recover only from publisher data. Test replay, challenge, cancelled update and competing writers. |
| PC-54 · Realized prices and confidence · 14, 47 | Require settlement proof, separate bids, asks, procurement lines, estimates and sales. Preserve quantity, date, FX, premium and shipping. | Show supported distributions, depreciation, anomaly flags and cost exclusions within comparable cohorts. | A bid or mixed lot cannot affect sale statistics. Every total reproduces from native charges or remains incomplete. |
| PC-55 · Scale and query plans · 43, 52 | Measure 10k, 100k and 1M synthetic observations, contention, migration, memory and API pagination. Optimize the measured bottleneck. | Compare plans, p50/p95, peak RSS, bytes per row, write rate and concurrent reader consistency on one runner. | Verify restart, zero lost rows, indexed pagination and measured cost of improvement in an isolated database. |
| PC-56 · Long-term retention · 55 | Evaluate compressed immutable history partitions and manifests with bounded cache and deletion watermarks. | Restore and reconcile counts and hashes, including market/certification releases and archived corrections. | Interrupted archival and an older backup cannot resurrect erased data. Test corrupt and missing partitions. |
| PC-57 · Multi-worker capacity decision · 55, 56 | Stage synthetic 1M products, 10M listings and 100M observations incrementally where resources allow. Measure reader blocking and lease contention. | Compare partitioned SQLite with separate queue/warehouse options, publish migration and rollback thresholds. | Report only achieved scales, resources and bottlenecks. Demonstrate fenced workers before claiming distributed support. |
| PC-58 · Full benchmark import · 36 | Accept a locally supplied permitted Blender ZIP, stream checked public measurements and checkpoint the release. | Paginate device/workload summaries and compare with the preserved sample. | No duplicate submission ID, hardware guess, account payload or automatic restricted download. Report actual eligible rows loaded. |
| PC-59 · Auction statistics · 30 | Validate [BidProwl research](https://bidprowl.com/research) aggregate files separately from the targeted search adapter. | Show dated geography, category, sample count and published quantiles with attribution. | Reconcile published cells without counting a single aggregate as a SKU, individual sale, live offer or price point on a specific device. |

## Additional identifier and index sources

The first expansion exposed two remaining gaps. A valid controller number can still lack a searchable device name. Public drive indexes can show changes by capacity even when an offer has vanished. Keep each publication independent of the canonical product and selling-price tables. PC-60 and PC-62 can proceed in parallel. The numbered tasks in each row are separate commits on a single implementation PR.

| Milestone and dependencies | Task 1 | Task 2 | Measurable acceptance |
| --- | --- | --- | --- |
| PC-60 · PCI reference catalog · 47, 51 | Verify [PCI ID Repository](https://github.com/pciutils/pciids) origin, version and redistribution terms. Bundle a bounded, inspectable attributed snapshot if allowed. | Expose exact vendor, controller and subsystem lookups with measured lookup outcomes and searchable names. | Reconcile raw keys against matched, ambiguous and unknown totals. No fallback from an unknown subsystem and zero automatic SKU merges. |
| PC-61 · USB reference catalog · 60 | Verify upstream permissions, class boundaries and endpoint availability. Implement a separate vendor/product parser with conflict checks. | Show USB namespace, provenance, measured totals and explicit unknowns in the reference lookup. | Never join numerically identical PCI and USB keys. Demonstrate replay, revision handling and collision quarantine. |
| PC-62 · Capacity-tier market index · 45 | Verify [HDDHunt](https://github.com/AdamDudley/hddhunt-price-index) data license, native currency, geography, effective dates, tier methodology and overlaps. | Validate daily tiers and show comparable changes and gaps separately from individual sellers. | Reconcile source rows, revisions, missing dates and withheld comparisons. Index cells add no independent offers, individual transaction prices or products. |

## Hardware observations and release reconciliation

The source review found two additional CC BY 4.0 aggregate tables. Use only the public summary tables and their licenses. Neither task may request individual device reports, republish probe identifiers, treat system reports as market shares or infer manufacturer compatibility. Use separate PRs and per-task commits. PC-63 and PC-64 run independently alongside the remaining scale and USB work.

| Milestone and dependencies | Task 1 | Task 2 | Measurable acceptance |
| --- | --- | --- | --- |
| PC-63 · Storage model evidence · 51 | Reconcile [Linux Hardware SMART](https://github.com/linuxhw/SMART) HDD, NVMe and SSD summary tables. Deduplicate sample IDs before aggregation. Withhold conflicts and malformed identities. | Add an attributed model/capacity lookup, class breakdowns and comparison exclusions without personal or system identifiers. | Show raw rows, excluded and duplicate counts, supported model groups and evidence counts. No lifetime, failure-rate, availability or unique SKU claims. |
| PC-64 · Display model evidence · 51 | Reconcile [Linux Hardware EDID](https://github.com/linuxhw/EDID) digital and analog summaries, preserving reported code, panel dimensions and resolutions where supported. | Add searchable variant groups with provenance, withheld cells and conflicting values. | Reconcile inputs and merged duplicates. A reused code never establishes one size or resolution. No per-user data. |
| PC-65 · Release measurements · 52, 58, 60 | Recheck the published editions, reference counts, registry diagnostics, seller identifiers, observed gaps and archive coverage. | Connect new publication counts to the dashboard and record deployment prerequisites, scale evidence and outstanding opportunities. | Use actual release counts. Keep overlapping populations and temporary trials separate. A missing source cannot silently become zero. |

## January 2027 delivery status

The [measured release](docs/RELEASE_MEASUREMENTS.md) reconciles the audit and PC-40 through PC-65 by evidence type. PC-50 delivered permission enforcement and published US item identifiers. Verification of a continuing direct US adapter remains open. PC-57 measured single-host capacity. Full target volume and distributed coordination remain open. PC-58 delivered the import path. Loading a full eligible external Blender ZIP remains open. These acceptance gaps persist independently of whether their code PRs merged.

## Authorized collection on a persistent host

The release audit found zero approved direct US sources in this checkout. Prioritize retained dated observations with documented rights. Treat operator permission for repeated API use, commercial comparison and retention as separate decisions. Default to no network. Never promote an index, cached file, indirectly reported price or unverified seller to available inventory.

The following rows each represent a separate PR. Use individual task commits. PC-66 through PC-69 can proceed independently with the existing publication interfaces. PC-70 joins the validated loaders. PC-71 can proceed alongside them and keeps PC-50 open until a permitted listing survives a restart.

| Milestone and dependencies | Task 1 | Task 2 | Measurable acceptance |
| --- | --- | --- | --- |
| PC-66 · Headless acquisition · 35, 53 | Provide one command for scheduled checks of explicitly selected, licensed publications with no web server or saved searches. | Expose a network-free status mode, per-source results, bounded shutdown and restart instructions. | No implicit network or writes. Reopen the same folder, verify due checks and deduplication, record eligible rows separately from new additions and isolate a failed source. |
| PC-67 · Daily seller identifiers · 50, 53 | Add a separate opt-in for the overwritten 1TB.us JSON identifiers after matching storage days. Reuse the CLI lock and enforce publisher cooldowns. | Measure last collection, verification, resolved and withheld rows. Test conflict, stale and cache behavior. | No second daily attempt across workers and CLI. No seller ID copied across days. A cached response cannot advance verification. No merchant access. |
| PC-68 · Weekly refresh evidence · 29, 35 | Respect cache evidence, rate-limit resets and publisher Retry-After across weekly discovery and data files. | Coordinate CLI and automatic workers through durable shared state. Test partial installation, failures and restart. | No cache renewal, no network during a persisted publisher block and no double installation. Preserve authorized manual backfill. |
| PC-69 · Seven US price histories · 39, 51 | Verify the [TechFuelHQ publications](https://techfuelhq.com/data/) for GPU, CPU, RAM, SSD, HDD, mini PC and OLED. Retain attributed dated observations with stable identity, source methodology, rejection counts and integrity checks. | Expose searchable local observations, a bounded refresh path and replay-safe retention. | Reconcile source hashes and counts by category, separate earlier methods and repeated item-days, reject incompatible revisions and report overlap with the daily catalog. No price enters the live ledger. |
| PC-70 · Combined acquisition evidence · 66–69 | Integrate seller and price-history checks with the headless runner, expose measurements and operator diagnostics. | Exercise permitted downloads within daily budgets, reopen the archive and inspect for changes, gaps and duplicate writes. | Document actual new, reused, failed and deferred observations. No fabricated verification or deployment. Include one offline rehearsal and an explicit opt-in command. |
| PC-71 · Approved direct market checks · 50 | Recheck direct public feed permissions and existing eBay, Best Buy and GSA paths. Identify a specific rights or configuration gap per candidate. | Support an authorized bounded search-to-ledger check with clear refusal before external calls when unauthorized. | Separate attempts, partial results, persisted IDs and current availability after reopen. Publish zero when there is no measured inventory. No paid provider, account setup, unapproved retention or deployment. |

## Release checks

For a realistic first release, run a saved DDR5 2×16 GB desktop memory search, a whole PC search with a discrete GPU and mixed drives, and a damaged-machine auction search. Verify source links, regional prices, module counts, shipping, deadline, duplicate grouping, retained history and stale behavior. Reconcile the final UI with the engine and the observation ledger. Publish actual coverage, latency, missing-field rates and exclusions alongside the release. Keep unverified endpoints out of claims about working live coverage.
