# How PC Scout can acquire paying subscribers

**January 1, 2027 · US launch hypothesis · 84 routes reviewed**

Start with small repair shops and managed service providers who quote computers for customers. Lead with a costly, repeatable mistake. A shop needs two 16 GB modules and sees a cheaper 32 GB listing. Is it one stick? Is the price a bid? Does it include delivery? Turn one answer into an indexed guide, a two-minute video and a parts-list worksheet. Then let subscribers repeat the comparison in their browser or preferred assistant. Compare those shops with people buying for one build before committing to a segment.

[Store requirements and listing drafts](STORES.md) · [Complete CSV](channels.csv) · [Buyer evidence and drafts](BUYER-CHANNELS.md) · [Search and repeat use](WEB-CHANNELS.md) · [AI clients and directories](AI-AND-DEVELOPER.md) · [Statistics and competing products](BENCHMARKS.md) · [AWS design and cost model](../../ops/aws/README.md) · [Delivery plan](../../docs/plan/DISTRIBUTION.md)

## The offer

One subscription covers the AWS PWA, iPhone and iPad, Android, Claude Code, Codex and ChatGPT as each channel passes review. Use the same interface and account across all surfaces. Price and web payment provider remain open. StoreKit and Play Billing are the planned store purchase paths. Make the scope, supported markets, illustrative results and cancellation terms public on the site. Require sign-up and payment before searches, price history, compatibility, saved lists or alerts. Account and cancellation controls must remain accessible after expiry. No checkout, affiliate links or subscription promotions inside the OpenAI experience.

The repository has **no measured subscriber funnel for this launch**. [Newegg reported](https://investors.newegg.com/pressrelease/newegg-announces-third-quarter-2026-results) that 20.9% of active customers bought twice or more in Q3 2026. Some may have made a second purchase for the same build. [GPUWatch](https://gpuwatch.com/pricing) and [PC Parts Lens](https://pcpartslens.com/pricing) advertise free capabilities and paid options at $5 and $9 per month respectively. These give a visitor credible alternatives. Demonstrate a specific avoided mistake before asking for payment.

[Postman](https://blog.postman.com/the-2026-state-of-the-api-report-agents-are-in-production-and-most-apis-arent-ready/) found 23.8% of respondents using MCP in production. [Vercel](https://vercel.com/blog/state-of-agent-skills) found 375 skills took 62% of installs. Neither measures PC shopping or paid conversion. There is no credible fixed conversion rate for “agentic micro SaaS” in this evidence. The [benchmark appendix](BENCHMARKS.md) preserves sample sizes, dates, definitions, caveats and the distinction between trials, first payments and purchases of hardware.

## What to set up, in order

Start Apple and Google publisher preparation alongside the first three acquisition tests. Build the website first. Package its reviewed customer assets for each store. Independently verify the purchasing account, offer, renewals, restoration, data rights, device behavior and publisher review. Track new paying accounts by first discovery, store of purchase and connected assistant separately. Include store fees in contribution. A download is not a first payment.

| Order | Investment | Why it might work | Decision signal |
| --- | --- | --- | --- |
| 1 | One original website comparison, Google and Bing indexing, ChatGPT Search and Claude search access | One page can answer four discovery paths. Build it around matching a kit and explaining a delivered total. | First payments per 1,000 qualified visitors and editorial hours per renewed account |
| 2 | YouTube walkthrough, the current permitted r/msp promotion thread and a LinkedIn company post | Reach people who quote equipment repeatedly. Reuse the same worked example and disclose affiliation. | Shop buyers returning for a second comparison, then renewing |
| 3 | Claude Code and Codex direct instructions, plus a private ChatGPT test on the same AWS reader | Low incremental installation work once sign-in is proven. Establish whether people reuse the tool across client jobs. | Distinct eligible accounts making a successful comparison within seven days of connecting |
| 4 | OpenAI and Claude directories, official MCP Registry and PulseMCP | Discovery outside our own site. Prepare the higher-effort reviews early. No assumption of acceptance, search placement or qualified clicks. | First payments attributed to each directory, separated from current subscribers who connected |
| 5 | A shareable, sanitized parts brief and an opt-in alert digest | The first brings another buyer into the workflow. The second gives the original buyer a reason to return. | Referred first payers per shared brief and repeat usage among consenting subscribers |
| 6 | LM Studio, Open WebUI, VS Code, selected creators and shop partnerships | GPU-intensive use and frequent quoting could compensate for smaller audience sizes. | Start only after observing requests or attributable paying users. Compare support burden and renewal. |

The first three can be built in parallel. Keep paid media, broad sponsorships, unsupported integrations and high-maintenance communities out of the first experiment. Hosting on AWS does not enroll the service in [AWS Marketplace](https://docs.aws.amazon.com/marketplace/latest/userguide/integrating-api-ai-agents-tools.html).

### What the list counts

The list covers four [storefronts](stores.json), 28 [AI and developer](ai.json), 23 [web and workflow](web.json), 28 [buyer and community](buyers.json) and one [cloud marketplace](aws.json) routes. It includes deliberate exclusions. An integration, a directory that lists it and a web search result have different work and evidence. Their audiences overlap. Never add them up as independent prospective users.

| Label | Meaning |
| --- | --- |
| first · 19 | Prepare the earliest assets or tests. Includes mandated clients and their review paths. |
| next · 18 | Reuse something that already works, after demonstrating demand. |
| test · 28 | Small conditional experiment with a named trigger or prerequisite. |
| hold · 19 | Poor fit, cost, policy or unproven demand blocks a recommendation. |
| discover · 53 | Can plausibly introduce a new buyer. Attribute a paid account once. |
| activate · 25 | Mainly useful after discovery. Measure first successful use. |
| retain · 6 | Mainly valuable to a current subscriber. Measure return and renewal. |

These are editorial priorities. Favor repeat buying intent, organic reach, existing asset reuse, permitted promotion and an observable path to payment. Downgrade dependence on approval, fees or continuous production. Effort is the incremental work after the shared service exists. Low usually means a configuration or reuse, medium means a distinct asset or flow, high means sustained integration, moderation or review. Costs list known requirements and uncertainties. No placement fee assumed is not a quote for zero operating cost. Inspect each linked source before acting. The list covers the researched candidates, not every site on the internet.

## Four-week pilot after release approval

1. **Prepare now.** Use the [shared PWA preview](../../docs/CUSTOMER_APP.md), [fictional page](../../ops/aws/site/index.html), [shop worksheet and draft](BUYER-CHANNELS.md) and [client examples](../../integrations/README.md). The page illustrates the delivered-price step after matching. The connector cannot yet match manufacturers or kit contents. Do not advertise missing functionality.
2. **Week 1.** After PC-204 and channel-specific approval, publish a kit guide and an auction-cost guide. Verify indexing controls, public canonical URLs, coverage statements, paid account isolation and cancellation. Record the date each page actually becomes searchable. Zero impressions cannot diagnose an offer.
3. **Week 2.** Reuse the kit example for the first three buyer placements. Proposed cap of three production hours and no purchased placement. Start the separate listing reviews when eligible. Keep price, region and offer constant across referrals. A directory is a separate cohort starting on its actual publication date.
4. **Weeks 3–4.** Compare one optional sanitized template against the guide traffic. Record which accounts first connect each host, try a comparison and return. Stop any placement immediately if permission changes. After the time cap, pause repeated manual posting without qualified visits. If visitors arrive without paying, inspect the offer and coverage before expanding.
5. **After maturation.** Allow 30 days from first eligible visit for payment and wait for the first renewal opportunity plus the refund window. Track the full four-week cohort even after postings stop. Compare margins per account, labor and cancellation patterns. For thin samples report the counts and extend observation. Require a second cohort before increasing spend. Do not describe nonrandom channel differences as causal uplift.

### Measurement contract

- Record a consented first-discovery code from the CSV, cohort week and broad buyer type if volunteered. Preserve direct or unknown separately when evidence is absent. Keep optional self-report distinct from a measured visit. Exclude staff, reviewers, duplicate browsers where reliably known, crawlers, prior payers and unrelated referrals. Never fingerprint a visitor. Attribute a first billing account to at most one channel.
- Count unique eligible visitors, then signups, first settled payments net of reversals, first completed comparable quote within seven days and a separate useful comparison on another day within 30 days. A tool call with no usable result is not activation. Count renewals due including cancellations and successful first renewals among them. Report refunds separately and reconcile to the billing ledger. Do not mix directory views, installs, API calls, bids or member reactivations into first payment counts.
- Keep identity resolution inside the account service. Export aggregates only. Avoid raw URLs, query text, serial numbers, location, client names, session credentials or billing identifiers. Allocate a shared production cost once across campaigns using a declared rule. Separate cash placement, acquisition hours and recurring service costs. Do not commit real analytics exports.
- Use the offline calculator for one attributable, nested discovery cohort at a time. Direct, unknown, self-report-only and activation-only usage belong in a separate reconciliation report. Rates are fractions. Undefined results are null, including cost per renewal while dates remain outstanding. The file below uses invented data only.

```sh
node scripts/channels.mjs --priority=first
node scripts/channels.mjs --cohort research/distribution/synthetic-cohort.json
node scripts/channels.mjs --csv > research/distribution/channels.csv
node --test scripts/channels.test.mjs
```

### What “free” costs

In the [synthetic example](synthetic-cohort.json), 200 visitors lead to 20 signups and five paying accounts. Three renew. At three hours valued at $40/hour, $0 placement spend still produces **$24 acquisition cost per payer** and **$40 per renewed account**. Cash CAC is zero. With no payers the cost per payer is undefined.

For planning only, a $10 monthly subscription yielding $8 contribution after variable costs recovers $24 over three fully collected months. If only 60% pay month two and 40% pay month three, expected three-month contribution per original subscriber is $8 × (1 + 0.6 + 0.4) = **$16**. At that limit, $120 of acquisition work needs eight new payers, rounded up. Replace those assumptions with realized net receipts after fees, refunds, data licenses, AWS use, alerts and variable support. Review fixed infrastructure separately. A placement that only helps existing members must justify its incremental cost through retained contribution instead.
