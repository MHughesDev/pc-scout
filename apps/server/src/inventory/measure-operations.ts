import type { DatabaseSync } from 'node:sqlite';

/** Recompute from retained rows inside the caller's read transaction. An
 * erased listing must vanish from seller groups and ingestion trends, while
 * genuine HTTP work and physical samples remain part of operational history. */
export function measureOperations(db: DatabaseSync, now: number, start: number) {
  const day = 86_400_000;
  const attempts = db.prepare(`SELECT h.provider, sum(h.ok) AS ok, sum(q.requests) AS n
    FROM runs r JOIN http_outcomes h ON h.run_id=r.id
    JOIN provider_quality q ON q.run_id=h.run_id AND q.provider=h.provider
    WHERE r.finished_ms > ? AND r.finished_ms <= ? GROUP BY h.provider`).all(now - 7 * day, now);
  const sellers = db.prepare(`SELECT o.provider, count(*) AS measured, sum(m.marketplace=0) AS direct,
    count(DISTINCT CASE WHEN m.marketplace=1 THEN substr(o.external_id,1,instr(o.external_id,':')-1)
      ELSE '' END) AS n
    FROM seller_scopes m JOIN offers o ON m.offer_id=o.id GROUP BY o.provider`).all();
  const backlog = db.prepare(`SELECT count(*) AS due, min(next_ms) AS earliest
    FROM saved_searches WHERE enabled=1 AND next_ms <= ? AND (lease_ms IS NULL OR lease_ms<=?)`).get(now, now)!;
  const schedule = db.prepare(`SELECT CASE
      WHEN r.outcome='error' OR p.state <> 'done' THEN 'failed'
      WHEN q.partial=1 THEN 'partial'
      WHEN q.unreconciled=1 OR p.rejected>0 OR q.layout_errors>0 THEN 'inconsistent'
      WHEN q.run_id IS NULL THEN 'unmeasured' ELSE 'completed' END AS outcome, count(*) AS n
    FROM collection_events e JOIN runs r ON r.id=e.run_id JOIN provider_runs p ON p.run_id=e.run_id
    LEFT JOIN provider_quality q ON q.run_id=p.run_id AND q.provider=p.provider
    WHERE e.origin='schedule' AND e.saved_ms > ? AND e.saved_ms<=? GROUP BY 1`).all(now - 7 * day, now);
  const volume = db.prepare(`SELECT e.saved_ms / 86400000 AS d, count(*) AS n,
    sum(e.saved_ms>?) AS h, sum(e.saved_ms>?) AS recent
    FROM collection_events e CROSS JOIN observations s ON s.run_id=e.run_id
    WHERE e.origin<>'file' AND e.saved_ms BETWEEN ? AND ? GROUP BY d`).all(now - day / 24, now - day, start, now);
  const storage = db.prepare(`SELECT sampled_ms, bytes FROM daily_storage
    WHERE utc_day>=? AND sampled_ms<=? ORDER BY utc_day`).all(start / day, now)
    .map(row => ({ ms: Number(row.sampled_ms), bytes: Number(row.bytes) }));
  return { attempts, sellers, volume, storage,
    scheduled: Object.fromEntries(schedule.map(r => [String(r.outcome), Number(r.n)])),
    due: Number(backlog.due), overdueMs: backlog.earliest == null ? null : now - Number(backlog.earliest) };
}
