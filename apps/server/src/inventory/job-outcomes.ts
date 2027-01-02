import type { DatabaseSync } from 'node:sqlite';

const WEEK = 7 * 86_400_000;

// The stable per-provider window UUID already exists on saved_sources. Its
// final attempt usually shares the UUID, while retries get independent IDs.
// Never copy a saved query, search ID, lease token or provider payload here.
export const jobSchema = `
  CREATE TABLE IF NOT EXISTS scheduled_jobs_v1 (
    job TEXT PRIMARY KEY, provider TEXT NOT NULL,
    opened_ms INTEGER NOT NULL, due_ms INTEGER, interval_ms INTEGER NOT NULL,
    claimed_ms INTEGER, lease_ms INTEGER, leases INTEGER NOT NULL DEFAULT 0,
    checkpoints INTEGER NOT NULL DEFAULT 0, deferrals INTEGER NOT NULL DEFAULT 0,
    finished_ms INTEGER, terminal TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS jobs_closed_v1 ON scheduled_jobs_v1(opened_ms) WHERE terminal IS NOT NULL;
  CREATE TABLE IF NOT EXISTS scheduled_attempts_v1 (
    run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    job TEXT NOT NULL REFERENCES scheduled_jobs_v1(job) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS attempts_by_job_v1 ON scheduled_attempts_v1(job);
  CREATE TRIGGER IF NOT EXISTS cancel_job_v1 AFTER DELETE ON saved_sources
  BEGIN
    UPDATE scheduled_jobs_v1 SET terminal='cancelled', lease_ms=NULL
    WHERE job=OLD.run_id AND terminal IS NULL;
  END;
`;

/** Run within the queue's existing fenced writer transactions. */
export function claimJob(db: DatabaseSync, id: string, job: string, now: number, lease: number,
  due: number | null, interval: number) {
  db.prepare(`DELETE FROM scheduled_jobs_v1 WHERE job IN
    (SELECT job FROM scheduled_jobs_v1 WHERE terminal IS NOT NULL AND opened_ms<=? LIMIT 128)`)
    .run(now - WEEK);
  // Count siblings before they are claimed. A pre-upgrade window's original
  // due time cannot be reconstructed from the retry deadline.
  db.prepare(`INSERT OR IGNORE INTO scheduled_jobs_v1(job,provider,opened_ms,due_ms,interval_ms)
    SELECT run_id, provider, ?, ?, ? FROM saved_sources WHERE search_id=? AND retry_ms IS NOT NULL`)
    .run(now, due, interval, id);
  db.prepare(`UPDATE scheduled_jobs_v1 SET claimed_ms=coalesce(claimed_ms,?), lease_ms=?, leases=leases+1
    WHERE job=?`).run(now, lease, job);
}

export function checkpointJob(db: DatabaseSync, job: string, at: number, retry: number | null, state: string) {
  db.prepare(`UPDATE scheduled_jobs_v1 SET lease_ms=NULL,
    checkpoints=checkpoints+(:state<>'deferred'), deferrals=deferrals+(:state='deferred'),
    terminal=CASE WHEN :closed THEN :state END, finished_ms=CASE WHEN :closed THEN :at END
    WHERE job=:job`).run({ job, at, state, closed: Number(retry === null) });
}

export function linkAttempt(db: DatabaseSync, job: string, run: string) {
  db.prepare('INSERT INTO scheduled_attempts_v1 VALUES(?,?)').run(run, job);
}
