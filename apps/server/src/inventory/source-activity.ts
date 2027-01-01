import type { DatabaseSync } from 'node:sqlite';
import { networkMatch } from './quality-report.js';

const day = 86_400_000;
const days = 7;
const lookbackDays = 30;
export const attemptLimit = 20_000;

// Use only persisted, instrumented attempts. An older observation, a file import
// or an eligibility skip cannot fill in missing evidence. Never return raw states,
// run IDs, reason text, search filters or listings from this endpoint.
const outcome = `CASE
  WHEN ${networkMatch} THEN 'matched'
  WHEN q.layout_errors > 0 THEN 'layout'
  WHEN p.state = 'timeout' THEN 'timeout'
  WHEN p.state = 'rate_limited' THEN 'rate_limited'
  WHEN p.state = 'needs_credentials' THEN 'credentials'
  WHEN p.state <> 'done' OR r.outcome <> 'completed' THEN 'failed'
  WHEN q.unreconciled THEN 'inconsistent'
  WHEN q.cache_hits > 0 THEN 'cached'
  WHEN q.partial THEN 'partial'
  WHEN q.requests = 0 THEN 'offline'
  WHEN q.source_rows = 0 THEN 'empty'
  WHEN p.rejected > 0 OR p.observed = 0 THEN 'rejected'
  WHEN q.unavailable >= p.normalized THEN 'unavailable'
  ELSE 'filtered'
END`;

function summarize(row: Record<string, unknown>) {
  return {
    attempts: Number(row.attempts), matches: Number(row.matches), observed: Number(row.observed),
    requests: Number(row.requests), cacheHits: Number(row.cacheHits), failures: Number(row.failures),
    partial: Number(row.partial), empty: Number(row.empty), cached: Number(row.cached),
    lastAttemptMs: Number(row.lastAttemptMs),
    lastNetworkMatchMs: row.lastNetworkMatchMs == null ? null : Number(row.lastNetworkMatchMs),
    lastOutcome: String(row.lastOutcome), lastCached: Boolean(row.lastCached), lastPartial: Boolean(row.lastPartial),
  };
}

/** Walk runs_recent newest first, then use the two (run_id, provider) indexes.
 * CROSS JOIN preserves that loop order. The extra attempt only signals truncation.
 * The limited sample and its summary share one SQLite snapshot across writers. */
export function sourceActivity(db: DatabaseSync, asOfMs: number) {
  const rows = db.prepare(`
    WITH sample AS MATERIALIZED (
      SELECT r.finished_ms, r.id, p.provider, r.finished_ms > ? AS recent,
             p.observed, q.requests, q.cache_hits, q.partial, p.state <> 'done' AS failed,
             ${outcome} AS result
        FROM runs r INDEXED BY runs_recent
        CROSS JOIN provider_quality q ON q.run_id = r.id
        CROSS JOIN provider_runs p ON p.run_id = q.run_id AND p.provider = q.provider
       WHERE r.finished_ms > ? AND r.finished_ms <= ?
       ORDER BY r.finished_ms DESC, r.id DESC, q.provider
       LIMIT ?
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY provider ORDER BY finished_ms DESC, id DESC) AS position
        FROM (SELECT * FROM sample ORDER BY finished_ms DESC, id DESC, provider LIMIT ?)
    )
    SELECT provider, (SELECT count(*) FROM sample) > ? AS limited,
           sum(recent) AS attempts, sum(recent AND result = 'matched') AS matches,
           sum(recent * requests) AS requests, sum(recent * observed) AS observed,
           sum(recent * cache_hits) AS cacheHits, sum(recent AND cache_hits > 0) AS cached,
           sum(recent * failed) AS failures, sum(recent * partial) AS partial,
           sum(recent AND result = 'empty') AS empty, max(finished_ms) AS lastAttemptMs,
           max(finished_ms) FILTER (WHERE result = 'matched') AS lastNetworkMatchMs,
           max(result) FILTER (WHERE position = 1) AS lastOutcome,
           max(cache_hits) FILTER (WHERE position = 1) AS lastCached,
           max(partial) FILTER (WHERE position = 1) AS lastPartial
      FROM ranked GROUP BY provider
  `).all(asOfMs - days * day, asOfMs - lookbackDays * day, asOfMs, attemptLimit + 1, attemptLimit, attemptLimit);
  return {
    asOfMs, days, lookbackDays, attemptLimit, limited: Boolean(rows[0]?.limited),
    measurements: new Map(rows.map(row => [String(row.provider), summarize(row)])),
  };
}
