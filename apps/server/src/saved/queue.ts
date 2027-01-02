import { checkpointJob, claimJob, jobSchema, linkAttempt } from '../inventory/job-outcomes.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FreshnessPolicy, SearchQuery } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import type { Ledger, CollectionRun } from '../inventory/ledger.js';
import { scheduleSummary } from './summary.js';
import { pageSchema, resumePage, savePage } from './pages.js';
import { dueSearches, dueSource, prioritySchema, rememberPriority } from './priority.js';
import { validateQuery } from './validation.js';
import { jitter, MAX_SAVED_SEARCHES } from './repository.js';

const HOUR = 3600_000;
// Longer than the maximum 60s search deadline. A late response still has to
// prove ownership in the same write transaction that stores its observations.
export const LEASE_MS = 90_000;
export interface Job {
  searchId: string;
  token: string;
  provider: string;
  runId: string;
  attempt: number;
  query: SearchQuery;
  page?: ReturnType<typeof resumePage>;
  /** Worker-local clock sampled after acquiring the writer, never serialized. */
  clock?: () => number;
}
export interface Limits { global: number; source: number }
interface Award {
  limits: Limits;
  eligible(job: Job): boolean;
  clock?: () => number;
}

export function requestLimits(env = process.env): Limits {
  function limit(value: string | undefined, fallback: number) {
    if (value === undefined) return fallback;
    if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 10_000) throw new Error('Invalid hourly collection limit');
    return Number(value);
  }
  return { global: limit(env.PC_SCOUT_REQUESTS_PER_HOUR, 240), source: limit(env.PC_SCOUT_SOURCE_PER_HOUR, 30) };
}

export class CollectionQueue {
  // Unforgeable in-process right to use one already charged slot. Losing
  // the job or process loses this right. The charge survives on disk.
  private readonly awards = new WeakMap<Job, { row: number | bigint; at: number }>();
  constructor(private readonly db: DatabaseSync, private readonly ledger: Pick<Ledger, 'record'>,
    private readonly policy: FreshnessPolicy = new Map()) {
    transaction(db, () => db.exec(prioritySchema + pageSchema + jobSchema));
  }

  summary(now: number) {
    return scheduleSummary(this.db, now);
  }

  awarded(job: Job) {
    return this.awards.has(job);
  }

  claim(now: number, award?: Award): Job | undefined {
    const db = this.db;
    if (!db.prepare(`SELECT 1 FROM saved_searches WHERE enabled = 1 AND owner = 'local' AND next_ms <= ?
      AND (lease_ms IS NULL OR lease_ms <= ?) LIMIT 1`).get(now, now)) return;
    const times = { now, old: now - 15 * 60_000 };
    const read = db.prepare('SELECT * FROM saved_searches WHERE id = ?');
    const claimNext = (searchId: string): Job | null => {
      const row = read.get(searchId)!;
      const disable = () => {
        // Quarantine a broken schedule instead of retrying the same head of the queue forever.
        db.prepare(`UPDATE saved_searches SET enabled = 0, status = 'invalid', revision = revision + 1,
          next_ms = NULL, token = NULL, lease_ms = NULL WHERE id = ?`).run(searchId);
        return null;
      };
      let query: SearchQuery;
      try {
        if (row.format !== 1) throw new Error();
        query = validateQuery(JSON.parse(String(row.query)), 'restore');
      } catch {
        // Invalid restored filters or a withdrawn adapter may never broaden collection.
        return disable();
      }
      if (row.window_ms == null) {
        db.prepare('DELETE FROM saved_sources WHERE search_id = ?').run(searchId);
        const insert = db.prepare(`INSERT INTO saved_sources(search_id, provider, run_id, retry_ms, state)
          VALUES(?, ?, ?, ?, 'pending')`);
        for (const provider of query.includeProviders!) insert.run(searchId, provider, randomUUID(), now);
      } else {
        const saved = db.prepare('SELECT provider FROM saved_sources WHERE search_id = ? LIMIT 21').all(searchId);
        if (saved.length !== query.includeProviders!.length ||
          saved.some(s => !query.includeProviders!.includes(String(s.provider)))) return disable();
      }
      const task = db.prepare(dueSource).get({ ...times, id: searchId });
      if (!task || !String(task.run_id).trim() || !Number.isSafeInteger(task.attempts) ||
          Number(task.attempts) < 0 || Number(task.attempts) >= 3 ||
          db.prepare('SELECT 1 FROM runs WHERE id = ?').get(task.run_id!)) return disable();
      const token = randomUUID();
      db.prepare(`UPDATE saved_searches SET window_ms = coalesce(window_ms, ?),
        token = ?, lease_ms = ?, status = 'running' WHERE id = ?`).run(now, token, now + LEASE_MS, searchId);
      claimJob(db, searchId, String(task.run_id), now, now + LEASE_MS,
        row.window_ms == null ? Number(row.next_ms) : null, Number(row.interval_min) * 60_000);
      return { searchId, token, provider: String(task.provider), runId: String(task.run_id),
        attempt: Number(task.attempts) + 1, query, page: resumePage(db, searchId, String(task.provider), now) };
    };
    // Each null removes one invalid row from the indexed due set. Quarantine
    // and lease an eligible neighbor atomically, without spending a job slot.
    return transaction(db, () => {
      const due = db.prepare(dueSearches).all({ ...times, cap: MAX_SAVED_SEARCHES });
      for (const candidate of due) {
        const job = claimNext(String(candidate.id));
        if (!job) continue;
        if (award && award.eligible(job)) {
          const at = Math.max(now, award.clock?.() ?? now);
          if (!this.owns(job, at)) throw Error('Lease lost');
          if (this.blockedUntil(job.provider, award.limits, at) <= at) {
            this.awards.set(job, { row: this.charge(job.provider, at), at });
          }
        }
        return job;
      }
    });
  }

  owns(job: Job, now: number) {
    return !!this.db.prepare(`SELECT 1 FROM saved_searches WHERE id = ? AND enabled = 1
      AND token = ? AND lease_ms > ?`).get(job.searchId, job.token, now);
  }

  release(job: Job) {
    this.db.prepare(`UPDATE saved_searches SET token = NULL, lease_ms = NULL, status = 'pending'
      WHERE id = ? AND token = ?`).run(job.searchId, job.token);
  }

  cooldown(provider: string, now: number, delay: number) {
    this.db.prepare(`INSERT INTO scheduled_cooldowns(provider, until_ms) VALUES(?, ?)
      ON CONFLICT(provider) DO UPDATE SET until_ms = max(until_ms, excluded.until_ms)`)
      .run(provider, Math.min(8_640_000_000_000_000, now + Math.ceil(delay)));
  }

  /** Rolling windows are shared across schedules, connections and restarts.
   * A reservation survives a crash even if the caller never receives a response. */
  blockedUntil(provider: string, limits: Limits, now: number) {
    const db = this.db;
    const cooldown = db.prepare('SELECT until_ms FROM scheduled_cooldowns WHERE provider = ?').get(provider);
    const global = db.prepare(`SELECT sent_ms FROM scheduled_requests WHERE sent_ms > ?
      ORDER BY sent_ms DESC LIMIT 1 OFFSET ?`).get(now - HOUR, limits.global - 1);
    const source = db.prepare(`SELECT sent_ms FROM scheduled_requests WHERE provider = ? AND sent_ms > ?
      ORDER BY sent_ms DESC LIMIT 1 OFFSET ?`).get(provider, now - HOUR, limits.source - 1);
    return Math.max(Number(cooldown?.until_ms ?? 0), global ? Number(global.sent_ms) + HOUR : 0,
      source ? Number(source.sent_ms) + HOUR : 0);
  }

  private charge(provider: string, now: number) {
    this.db.prepare('DELETE FROM scheduled_requests WHERE sent_ms <= ?').run(now - HOUR);
    return this.db.prepare('INSERT INTO scheduled_requests(provider, sent_ms) VALUES(?, ?)').run(provider, now)
      .lastInsertRowid;
  }

  reserve(job: Job, limits: Limits, requested: number, eligible?: (job: Job) => boolean) {
    const awarded = this.awards.get(job);
    const result = transaction(this.db, () => {
      const now = Math.max(requested, job.clock?.() ?? requested);
      if (!this.owns(job, now)) throw new Error('Lease lost');
      if (eligible && !eligible(job)) throw new Error('Collection permission lost');
      if (awarded) {
        const pause = this.db.prepare('SELECT until_ms FROM scheduled_cooldowns WHERE provider=?').get(job.provider);
        if (pause && Number(pause.until_ms) > now) return Number(pause.until_ms);
        // Anchor expiry at dispatch even when the claimant was delayed by
        // pacing. No stale owner or second request can reuse the ticket.
        if (now < awarded.at || !this.db.prepare(`UPDATE scheduled_requests SET sent_ms=?
            WHERE rowid=? AND provider=? AND sent_ms=?`).run(now, awarded.row, job.provider, awarded.at).changes)
          throw Error('First reservation lost');
        return 0;
      }
      const until = this.blockedUntil(job.provider, limits, now);
      if (until > now) return until;
      this.charge(job.provider, now);
      return 0;
    });
    this.awards.delete(job);
    return result;
  }

  defer(job: Job, now: number, until: number) {
    transaction(this.db, () => {
      this.advance(job, now, 'deferred', until, 0);
      this.db.prepare(`INSERT INTO scheduled_priorities_v1(search_id, provider, waiting_ms)
        VALUES(?, ?, ?) ON CONFLICT(search_id, provider) DO UPDATE SET
        waiting_ms = coalesce(waiting_ms, excluded.waiting_ms)`).run(job.searchId, job.provider, now);
    });
  }

  finish(job: Job, run: CollectionRun, retryAfter = 0, random = Math.random, matched?: ReadonlySet<string>) {
    const status = run.providers[0]!;
    const partial = !!run.batches.get(job.provider)?.length;
    const retry = job.attempt < 3 && !partial &&
      ['timeout', 'error', 'rate_limited', 'circuit_open'].includes(status.state);
    const at = retry ? Math.max(retryAfter, run.finishedMs + 30_000 * 2 ** (job.attempt - 1) + jitter(random)) : null;
    const state = status.state === 'done' ? (status.truncated ? 'partial' : 'done')
      : partial ? 'partial' : status.state;
    // Empty failed attempts retain their own diagnostic record. Only the final
    // attempt can write prices, under the stable per-source window ID.
    const attemptId = retry ? randomUUID() : job.runId;
    const result = this.ledger.record({ ...run, id: attemptId }, () => {
      this.advance(job, run.finishedMs, state, at, 1);
    }, matched && status.kept === matched.size && status.state === 'done'
      ? { searchId: job.searchId, provider: job.provider, matched } : undefined, () => {
      linkAttempt(this.db, job.runId, attemptId);
      if (status.state === 'done' && run.outcome === 'completed' && status.quality?.requests &&
        status.quality.cacheHits === 0) savePage(this.db, job, run.finishedMs);
      if (matched && status.kept === matched.size && status.state === 'done' && !status.truncated &&
          run.outcome === 'completed' && status.quality?.requests && status.quality.cacheHits === 0) {
        rememberPriority(this.db, job, matched, run.finishedMs, this.policy);
      } else {
        this.db.prepare('UPDATE scheduled_priorities_v1 SET waiting_ms=NULL WHERE search_id=? AND provider=?')
          .run(job.searchId, job.provider);
      }
    });
    return { ...result, state };
  }

  private advance(job: Job, now: number, state: string, at: number | null, increment: number) {
    const db = this.db;
    // Network completion stays fixed. Waiting for SQLite cannot extend a lease
    // or cause a response to look newer than its actual collection time.
    if (!this.owns(job, Math.max(now, job.clock?.() ?? now))) throw new Error('Lease lost');
    // A distant source cooldown must not hold healthy siblings behind it across
    // later windows. The shared cooldown and reservations remain in force.
    if (at != null) {
      const window = db.prepare('SELECT window_ms + interval_min * 60000 AS end FROM saved_searches WHERE id = ?')
        .get(job.searchId)!;
      if (at >= Number(window.end)) at = null;
    }
    const updated = db.prepare(`UPDATE saved_sources SET state = ?, attempts = attempts + ?, retry_ms = ?
      WHERE search_id = ? AND provider = ? AND run_id = ? AND retry_ms IS NOT NULL`)
      .run(state, increment, at, job.searchId, job.provider, job.runId);
    if (!updated.changes) throw new Error('Checkpoint lost');
    checkpointJob(db, job.runId, now, at, state);
    const progress = db.prepare(`
      SELECT min(retry_ms) AS next, sum(state = 'done') AS ok, sum(state = 'partial') AS partial,
        sum(state = 'deferred') AS deferred, count(*) AS total FROM saved_sources WHERE search_id = ?
    `).get(job.searchId)!;
    if (progress.next != null) {
      db.prepare(`UPDATE saved_searches SET next_ms = ?, token = NULL, lease_ms = NULL, status = ? WHERE id = ?`)
        .run(progress.next, Number(progress.next) <= now ? 'pending' : state === 'deferred' ? 'deferred' : 'retrying',
          job.searchId);
      return;
    }
    // Coalesce downtime into one window. Never enqueue a burst of missed slots.
    const outcome = progress.ok === progress.total ? 'completed'
      : progress.deferred === progress.total ? 'deferred'
      : progress.ok || progress.partial ? 'partial' : 'failed';
    db.prepare(`UPDATE saved_searches SET token = NULL, lease_ms = NULL, last_ms = coalesce(?, last_ms), status = ?,
      next_ms = CASE WHEN window_ms + interval_min * 60000 > ? THEN window_ms ELSE ? END + interval_min * 60000,
      window_ms = NULL WHERE id = ?`).run(outcome === 'deferred' ? null : now, outcome, now, now, job.searchId);
  }
}
