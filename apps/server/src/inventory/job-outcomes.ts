import type { JobCounters, JobReport } from '@pc-scout/core';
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
    renewals INTEGER NOT NULL DEFAULT 0, abandoned INTEGER NOT NULL DEFAULT 0,
    interrupted INTEGER NOT NULL DEFAULT 0, finished_ms INTEGER, terminal TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS jobs_closed_v1 ON scheduled_jobs_v1(opened_ms) WHERE terminal IS NOT NULL;
  CREATE TABLE IF NOT EXISTS scheduled_attempts_v1 (
    run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    job TEXT NOT NULL REFERENCES scheduled_jobs_v1(job) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS attempts_by_job_v1 ON scheduled_attempts_v1(job);
  -- A normal checkpoint has cleared the job lease before the queue advances.
  -- A different owner implies expiry. A yielded lease can be reclaimed at once.
  CREATE TRIGGER IF NOT EXISTS observe_lease_v1 AFTER UPDATE OF lease_ms ON saved_searches
  WHEN OLD.token IS NOT NULL AND OLD.lease_ms IS NOT NEW.lease_ms
  BEGIN
    UPDATE scheduled_jobs_v1 SET
      renewals=renewals+(OLD.token IS NEW.token AND NEW.lease_ms>OLD.lease_ms),
      abandoned=abandoned+(NEW.token IS NOT NULL AND OLD.token<>NEW.token),
      interrupted=interrupted+(NEW.token IS NULL AND NEW.enabled=1 AND NEW.window_ms IS NOT NULL),
      lease_ms=CASE WHEN OLD.token IS NEW.token THEN NEW.lease_ms END
    WHERE job IN (SELECT run_id FROM saved_sources WHERE search_id=OLD.id) AND lease_ms IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS disable_job_v1 AFTER UPDATE OF enabled ON saved_searches
  WHEN NEW.enabled=0
  BEGIN
    UPDATE scheduled_jobs_v1 SET terminal='cancelled', lease_ms=NULL WHERE terminal IS NULL
      AND job IN (SELECT run_id FROM saved_sources WHERE search_id=OLD.id);
  END;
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

const jobs = `
  SELECT j.*, s.retry_ms,
    (SELECT count(*) FROM scheduled_attempts_v1 a JOIN collection_events e USING(run_id)
      WHERE a.job=j.job AND e.origin='schedule') AS linked,
    CASE WHEN j.terminal IS NULL AND j.lease_ms>:now THEN 'running'
      WHEN j.terminal IS NULL AND j.lease_ms<=:now THEN 'abandoned'
      WHEN j.terminal IS NULL AND j.interrupted>0 AND s.retry_ms<=:now THEN 'interrupted'
      WHEN j.terminal IS NULL THEN 'queued'
      WHEN j.terminal IN ('cancelled','partial','deferred') THEN j.terminal
      WHEN j.terminal<>'done' THEN 'failed'
      WHEN p.state='done' AND r.outcome='completed' AND p.rejected=0
        AND q.requests>0 AND q.cache_hits=0 AND q.partial=0 AND q.layout_errors=0 AND q.unreconciled=0
        AND r.started_ms>=j.opened_ms AND r.finished_ms BETWEEN r.started_ms AND :now
        AND r.finished_ms=j.finished_ms THEN 'complete'
      ELSE 'inconclusive' END AS outcome
  FROM scheduled_jobs_v1 j LEFT JOIN saved_sources s ON s.run_id=j.job
    LEFT JOIN scheduled_attempts_v1 a ON a.run_id=j.job AND a.job=j.job
    LEFT JOIN runs r ON r.id=a.run_id
    LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=j.provider
    LEFT JOIN provider_quality q ON q.run_id=p.run_id AND q.provider=p.provider
  WHERE (j.opened_ms>:since OR j.terminal IS NULL) AND j.opened_ms<=:now`;

export function jobCounts(db: DatabaseSync, now: number) {
  const args = { now, since: now - WEEK };
  // Current work is included even when its window first opened before this week.
  const result = db.prepare(`WITH jobs AS (${jobs})
    SELECT count(*) AS jobs, sum(leases) AS leases, sum(renewals) AS renewals,
      sum(checkpoints) AS attempts, sum(linked) AS linked, sum(abs(checkpoints-linked)) AS residual,
      sum(deferrals) AS deferrals, sum(outcome='running') AS running, sum(outcome='complete') AS complete,
      sum(outcome='partial') AS partial, sum(outcome='failed') AS failed, sum(outcome='cancelled') AS cancelled,
      sum(outcome='deferred') AS deferred, sum(outcome='inconclusive') AS inconclusive,
      sum(outcome='queued') AS queued, sum(outcome='abandoned') AS abandoned,
      sum(outcome='interrupted') AS interrupted, sum(abandoned+(outcome='abandoned')) AS expirations,
      sum(interrupted) AS releases,
      sum(outcome='complete' AND (interrupted+abandoned>0 OR checkpoints>1)) AS recovered,
      sum(terminal IS NULL AND retry_ms<=:now AND coalesce(lease_ms,0)<=:now) AS due,
      sum(finished_ms BETWEEN claimed_ms AND :now AND due_ms>=0 AND finished_ms>=due_ms+interval_ms) AS late
    FROM jobs`).get(args)!;
  return Object.fromEntries(Object.entries(result).map(([key, n]) => [key, Number(n)])) as JobCounters;
}

export function jobOutcomes(db: DatabaseSync, now: number): JobReport | null {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='scheduled_jobs_v1' AND type='table'").get()) return null;
  const args = { now, since: now - WEEK };
  const counts = jobCounts(db, now);
  const clocks = db.prepare(`WITH jobs AS (${jobs})
    SELECT count(claimed_ms) AS claimed,
      count(*) FILTER (WHERE due_ms>=0 AND claimed_ms BETWEEN due_ms AND :now) AS timed,
      max(finished_ms) FILTER (WHERE outcome='complete') AS lastCompleteMs FROM jobs`).get(args)!;
  const timed = Number(clocks.timed);
  const wait = timed ? db.prepare(`SELECT claimed_ms-due_ms AS ms FROM scheduled_jobs_v1
    WHERE (opened_ms>:since OR terminal IS NULL) AND opened_ms<=:now
      AND due_ms>=0 AND claimed_ms BETWEEN due_ms AND :now ORDER BY ms LIMIT 1 OFFSET :i`)
    .get({ ...args, i: Math.ceil(.95 * timed) - 1 }) : null;
  // Count retained observations at their actual save clock, even if the
  // attempt mapping is unavailable. Erasure and compaction reduce these rows.
  const work = db.prepare(`SELECT sum(e.saved_ms>:hour) AS rowsHour, count(*) AS rowsDay
    FROM collection_events e CROSS JOIN observations o ON o.run_id=e.run_id
    WHERE e.origin='schedule' AND e.saved_ms>:day AND e.saved_ms<=:now`)
    .get({ now, day: now - 86_400_000, hour: now - 3_600_000 })!;
  const missing = db.prepare(`SELECT count(*) AS unmapped FROM collection_events e
    LEFT JOIN scheduled_attempts_v1 a USING(run_id)
    WHERE e.origin='schedule' AND e.saved_ms>:since AND e.saved_ms<=:now AND a.job IS NULL`).get(args)!;
  const due = db.prepare(`SELECT sum(json_array_length(query,'$.includeProviders')) AS n FROM saved_searches
    WHERE enabled=1 AND owner='local' AND window_ms IS NULL AND next_ms<=?
      AND json_type(query,'$.includeProviders')='array'`).get(now)!;
  return { ...counts, timed, claimed: Number(clocks.claimed), p95Ms: wait ? Number(wait.ms) : null,
    lastCompleteMs: clocks.lastCompleteMs == null ? null : Number(clocks.lastCompleteMs),
    rowsHour: Number(work.rowsHour), rowsDay: Number(work.rowsDay), unmapped: Number(missing.unmapped),
    dueBeforeOpen: Number(due.n) };
}
