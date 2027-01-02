# Local collection incidents

Only explicit local saved schedules supply an expected provider cadence. A paused schedule suppresses evaluation unless another schedule for that source remains active. Invalid restored schedules need review. The report uses provider and wildcard freshness targets, in that order. A regional listing target cannot establish the region of an entire source. Without a configured target the provider has no overdue rule.

Allow the longer of the fastest active interval and target plus one lease for dispatch. This grace period has no effect on listing visibility or stock verification. The earliest estimated local opportunity combines schedule, checkpoint, lease, cooldown and shared hourly request limits. It assumes the same settings across workers. Future reservations, disabled collection, credentials and source rights can delay or prevent dispatch. Opening the report does not initiate any requests, change consent or increase a budget.

## Evidence rules

Recompute the latest episode for each provider and signal over up to twelve terminal scheduled jobs finished within seven days, oldest first. Only the final attempt of each job counts. A missing mapping, cached read, credential skip or partial success cannot verify a check or resolve an existing signal. No incident history is written. The current configuration applies to the retained sample. An episode that leaves the sample has unknown history.

- Require at least three measured jobs before diagnosing an overdue check. Start the deadline at the previous complete network read's start. A later cache hit leaves that deadline unchanged.
- Three consecutive measured network failures suggest an outage. Three consecutive layout or accounting errors flag a possible format change. Investigate source quality before attributing a cause.
- Three consecutive empty reads need at least three earlier nonempty reads. Providers can serve different queries over time. This is a change in retained input, never proof of missing external listings.
- A complete uncached outcome resolves overdue, failure and layout episodes. Nonempty input is needed to resolve an empty streak. Current episodes become ongoing after one configured interval. Resolved episodes include the recovery time.

Open **Data health → Collection → Collection incidents**. Filter to open sources, choose a provider and check the time of the last complete read. Each signal shows supporting sample or streak length, detection time and recovery advice. The next opportunity uses local time limits displayed in UTC. This panel assesses the provider's scheduled reads. See Provider freshness for individual stock verification. Never use a healthy provider check as evidence that a specific listing remains available.

The local health API exposes `incidents`. No additional tables or rollback steps are required. Run `node --import tsx --test test/health-rules.test.ts` in `apps/server` for offline checks.
