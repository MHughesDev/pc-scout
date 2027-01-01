import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { comparable, readEvidence, storedLifecycle, trustworthyRead } from '../inventory/freshness.js';
import { conflicts, identityOf, type Snapshot } from '../inventory/identity.js';
import { prices } from '../valuation/inputs.js';
import type { Job } from './queue.js';

// This independently versioned projection stores only per-schedule timing
// hints. A changed scope or revoked consent invalidates all of its hints.
export const prioritySchema = `
  CREATE TABLE IF NOT EXISTS scheduled_priorities_v1 (
    search_id TEXT NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    waiting_ms INTEGER,
    target_ms INTEGER,
    changed_ms INTEGER,
    deadline_ms INTEGER,
    PRIMARY KEY(search_id, provider)
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS scheduled_priority_reset_v1
  AFTER UPDATE OF enabled, query, interval_min ON saved_searches
  WHEN NEW.enabled = 0 OR OLD.query <> NEW.query OR OLD.interval_min <> NEW.interval_min
  BEGIN DELETE FROM scheduled_priorities_v1 WHERE search_id = NEW.id; END;
`;

// Rank only eligible jobs. A source deferred by a reservation keeps its
// original wait across windows. Older work eventually outranks every boost.
const rank = `CASE
  WHEN p.waiting_ms <= :old THEN p.waiting_ms - :old - 1
  WHEN p.deadline_ms > :now AND p.deadline_ms <= :now + 3600000 THEN p.deadline_ms - :now
  WHEN p.changed_ms BETWEEN :now - 86400000 AND :now THEN 3600001
  WHEN p.target_ms <= :now THEN 3600002 + max(0, 3600000 - (:now - p.target_ms))
  ELSE 7200003 END`;

export const dueSearches = `
  SELECT s.id FROM saved_searches s
  WHERE s.enabled = 1 AND s.owner = 'local' AND s.next_ms <= :now
    AND (s.lease_ms IS NULL OR s.lease_ms <= :now)
  ORDER BY CASE WHEN s.next_ms <= :old THEN s.next_ms - :old - 1 ELSE coalesce((
    SELECT min(${rank}) FROM scheduled_priorities_v1 p
    WHERE p.search_id = s.id AND (s.window_ms IS NULL OR EXISTS (
      SELECT 1 FROM saved_sources x WHERE x.search_id = s.id AND x.provider = p.provider
      AND x.retry_ms <= :now))
  ), 7200003) END, s.next_ms, s.id LIMIT :cap
`;

export const dueSource = `
  SELECT x.* FROM saved_sources x
  LEFT JOIN scheduled_priorities_v1 p ON p.search_id = x.search_id AND p.provider = x.provider
  WHERE x.search_id = :id AND x.retry_ms <= :now
  ORDER BY ${rank}, x.retry_ms, x.provider LIMIT 1
`;

function verified(row: Record<string, SQLOutputValue>, now: number, policy: FreshnessPolicy) {
  const data = JSON.parse(String(row.snapshot)) as Snapshot;
  const time = Number(row.observed_ms);
  const lifecycle = storedLifecycle(data, row, time, now, policy);
  if (trustworthyRead(lifecycle)) return { data, lifecycle, time };
}

type Point = NonNullable<ReturnType<typeof verified>>;

function changed(a: Point, b: Point) {
  if (a.time <= b.time || !b.data.specs || !Array.isArray(b.data.flags) ||
    !comparable(a.data, b.data) || conflicts(identityOf(a.data), identityOf(b.data))) return false;
  if (a.lifecycle.evidence !== 'missing_signal' && b.lifecycle.evidence !== 'missing_signal'
    && a.lifecycle.state !== b.lifecycle.state) return true;
  const current = prices(a.data), previous = prices(b.data);
  return (['ask', 'bid', 'buy_now'] as const).some(kind => {
    const x = current[kind], y = previous[kind];
    return x && y && x.currency === y.currency && x.amount !== y.amount;
  });
}

/** Called after observation writes, still inside the lease-fenced commit.
 * Compare only matched, verified observations and their immediate predecessor.
 * No per-offer state, keyword, seller or outbound URL enters the queue. */
export function rememberPriority(db: DatabaseSync, job: Job, matched: ReadonlySet<string>,
  now: number, policy: FreshnessPolicy) {
  const select = `SELECT s.offer_id, s.observed_ms, s.snapshot, o.provider, o.external_id, ${readEvidence}
    FROM observations s JOIN offers o ON o.id = s.offer_id
    JOIN runs r ON r.id = s.run_id
    LEFT JOIN provider_runs p ON p.run_id = r.id AND p.provider = o.provider
    LEFT JOIN provider_quality q ON q.run_id = r.id AND q.provider = o.provider`;
  const rows = db.prepare(select + ' WHERE s.run_id = ? AND o.provider = ? AND o.latest = s.id')
    .iterate(job.runId, job.provider);
  const previous = db.prepare(select + `
    WHERE s.offer_id = ? ORDER BY s.observed_ms DESC, s.id DESC LIMIT 1 OFFSET 1`);
  let deadline: number | null = null, change: number | null = null, target: number | null = null;
  for (const row of rows) {
    if (!matched.has(job.provider + ':' + row.external_id)) continue;
    const point = verified(row, now, policy);
    if (!point) continue;
    const expires = Number(row.started_ms) + point.lifecycle.windowMinutes * 60_000;
    target = Math.min(target ?? expires, expires);
    if (point.data.listingType === 'auction' && point.data.endsAt &&
      !['removed', 'unavailable'].includes(point.lifecycle.state)) {
      const end = Date.parse(point.data.endsAt);
      if (end > now) deadline = Math.min(deadline ?? end, end);
    }
    const prior = previous.get(row.offer_id!);
    if (prior && Number(prior.finished_ms) <= now) {
      const before = verified(prior, Number(prior.finished_ms), policy);
      if (before && changed(point, before)) change = Math.max(change ?? 0, point.time);
    }
  }
  db.prepare(`INSERT INTO scheduled_priorities_v1(search_id, provider, target_ms, changed_ms, deadline_ms)
    VALUES(?, ?, ?, ?, ?) ON CONFLICT(search_id, provider) DO UPDATE SET
      waiting_ms = NULL, target_ms = excluded.target_ms, changed_ms = excluded.changed_ms,
      deadline_ms = excluded.deadline_ms`).run(job.searchId, job.provider, target, change, deadline);
}
