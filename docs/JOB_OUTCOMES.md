# Scheduled source jobs

A job is one selected source in one saved-search window. Downtime can coalesce multiple missed slots into one actual window. The stable source checkpoint identifies the job. A claim creates a lease. A reservation or deferral can finish without a recorded attempt. A committed provider invocation gets its own attempt ID, even during retry backoff. The final attempt can share the job UUID.

The local extensions `scheduled_jobs_v1` and `scheduled_attempts_v1` are installed with the collection queue. They contain local IDs, provider names, counts, timestamps and status. A pause, replacement or deletion cancels unfinished jobs. Completed jobs retain their outcome independently. A bounded cleanup on claim removes closed jobs opened seven or more days ago. Inventory history is independent. Backups include the projections. Older databases have no historical mappings. Never infer an original deadline from a retry date.

## Classification

The cohort covers jobs opened in the past seven days and any older work still open. The dashboard compares committed checkpoint increments with independently joined scheduled collection events, summing absolute discrepancies per job. A lease expiry without a result is abandoned until reclaimed. A clean release is interrupted. Renewal preserves the lease count. A retry, abandonment or interruption followed by a complete read counts as one recovery. Lateness means finishing at least one configured interval after the original deadline, even when initial dispatch was delayed. Rejected stale writers record no outcome.

Partial pages and cache-only checks cannot complete a job. A complete attempt requires an uncached measured request, a successful run, consistent accounting, valid start and finish timestamps and no layout or storage errors. It may have zero matching rows. No permission, freshness window or quota changes when an outcome changes.
