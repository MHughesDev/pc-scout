# Scheduled source jobs

A job is one selected source in one saved-search window. Downtime can coalesce multiple missed slots into one actual window. The stable source checkpoint identifies the job. A claim creates a lease. A reservation or deferral can finish without a recorded attempt. A committed provider invocation gets its own attempt ID, even during retry backoff. The final attempt can share the job UUID.

The local extensions `scheduled_jobs_v1` and `scheduled_attempts_v1` are installed with the collection queue. They contain local IDs, provider names, counts, timestamps and status. A pause, replacement or deletion cancels unfinished jobs. Completed jobs retain their outcome independently. A bounded cleanup on claim removes closed jobs opened seven or more days ago. Inventory history is independent. Backups include the projections. Older databases have no historical mappings. Never infer an original deadline from a retry date.
