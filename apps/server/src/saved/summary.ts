import type { DatabaseSync } from 'node:sqlite';
import { pageLifetime } from './pages.js';

/** Point-in-time schedule counts across workers. No identifiers or filters. */
export function scheduleSummary(db: DatabaseSync, now: number) {
  return db.prepare(`
    SELECT count(*) FILTER (WHERE enabled = 1) AS enabled,
      count(*) FILTER (WHERE enabled = 1 AND next_ms <= :now
        AND (lease_ms IS NULL OR lease_ms <= :now)) AS due,
      count(*) FILTER (WHERE lease_ms > :now) AS leased,
      count(*) FILTER (WHERE enabled = 1 AND next_ms > :now
        AND status IN ('deferred', 'retrying')) AS delayed,
      count(*) FILTER (WHERE enabled = 1 AND next_ms > :now
        AND status NOT IN ('deferred', 'retrying')) AS waiting,
      count(*) FILTER (WHERE status = 'paused') AS paused,
      count(*) FILTER (WHERE status = 'invalid') AS invalid,
      count(*) FILTER (WHERE status = 'deferred') AS deferred,
      count(*) FILTER (WHERE status = 'retrying') AS retrying,
      count(*) FILTER (WHERE status = 'partial') AS partial,
      count(*) FILTER (WHERE status = 'failed') AS failed,
      (SELECT count(*) FROM scheduled_pages_v1 WHERE saved_ms BETWEEN :after AND :now) AS pageCheckpoints
    FROM saved_searches WHERE owner = 'local'
  `).get({ now, after: now - pageLifetime })!;
}
