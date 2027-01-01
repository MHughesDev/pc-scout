import type { DatabaseSync } from 'node:sqlite';
import type { ScheduledPage } from '@pc-scout/providers';
import type { Job } from './queue.js';

// Only an adapter with a deterministic SKU sort and a confirmed numeric
// position can opt in. Never persist access keys, URLs or opaque cursors.
export const pageSchema = `
  CREATE TABLE IF NOT EXISTS scheduled_pages_v1 (
    search_id TEXT PRIMARY KEY REFERENCES saved_searches(id) ON DELETE CASCADE,
    next_page INTEGER NOT NULL CHECK(next_page BETWEEN 2 AND 5),
    saved_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS scheduled_pages_reset_v1
  AFTER UPDATE OF enabled, query, interval_min ON saved_searches
  WHEN NEW.enabled = 0 OR OLD.query <> NEW.query OR OLD.interval_min <> NEW.interval_min
  BEGIN DELETE FROM scheduled_pages_v1 WHERE search_id = NEW.id; END;
`;

export const pageLifetime = 24 * 3600_000;

export function resumePage(db: DatabaseSync, id: string, provider: string, now: number): ScheduledPage | undefined {
  if (provider !== 'bestbuy' || process.env.PC_SCOUT_BESTBUY_BACKFILL !== '1') return;
  const row = db.prepare('SELECT next_page FROM scheduled_pages_v1 WHERE search_id = ? AND saved_ms BETWEEN ? AND ?')
    .get(id, now - pageLifetime, now);
  return { first: Number(row?.next_page ?? 1) };
}

export function savePage(db: DatabaseSync, job: Job, now: number) {
  if (job.provider !== 'bestbuy') return;
  const next = job.page?.next;
  if (!job.page) {
    db.prepare('DELETE FROM scheduled_pages_v1 WHERE search_id = ?').run(job.searchId);
    return;
  }
  if (next === undefined || !Number.isInteger(next) || (next !== 1 && next <= job.page.first) || next > 5) return;
  // Partial reads may have complete leading pages. Keep their continuation
  // alongside those observations, but never upgrade the lifecycle evidence.
  const quality = db.prepare(`SELECT 1 FROM provider_quality q
    JOIN provider_runs p ON p.run_id = q.run_id AND p.provider = q.provider
    WHERE q.run_id = ? AND q.provider = 'bestbuy' AND p.state = 'done'
      AND q.requests > 0 AND q.cache_hits = 0 AND q.layout_errors = 0 AND q.unreconciled = 0
      AND q.extraction_rejected = coalesce(json_extract(q.reasons, '$.query_mismatch'), 0)
      AND q.normalization_rejected = 0 AND p.rejected = 0`).get(job.runId);
  if (!quality) return;
  if (next === 1) {
    db.prepare('DELETE FROM scheduled_pages_v1 WHERE search_id = ?').run(job.searchId);
    return;
  }
  db.prepare(`INSERT INTO scheduled_pages_v1 VALUES(?, ?, ?)
    ON CONFLICT(search_id) DO UPDATE SET next_page=excluded.next_page, saved_ms=excluded.saved_ms`)
    .run(job.searchId, next, now);
}
