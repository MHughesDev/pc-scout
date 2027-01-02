import type { DatabaseSync } from 'node:sqlite';

export function funnelWriter(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS source_funnel_v1(
    run_id TEXT NOT NULL, provider TEXT NOT NULL, unique_ids INTEGER, duplicate_ids INTEGER,
    visible INTEGER, grouped INTEGER, omitted INTEGER, retries INTEGER, residual INTEGER,
    PRIMARY KEY(run_id,provider),
    FOREIGN KEY(run_id,provider) REFERENCES provider_quality(run_id,provider) ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID`);
  return db.prepare('INSERT INTO source_funnel_v1 VALUES (?,?,?,?,?,?,?,?,?)');
}

// Preserve offline reads of ledgers predating the optional extension. Never
// install a table or infer old display counters during a measurement.
export function funnelJoin(db: DatabaseSync) {
  const installed = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='source_funnel_v1'").get();
  return installed ? 'LEFT JOIN source_funnel_v1 f ON f.run_id=q.run_id AND f.provider=q.provider' :
    'LEFT JOIN (SELECT NULL unique_ids,NULL duplicate_ids,NULL visible,NULL grouped,NULL omitted,NULL retries,NULL residual) f ON 0';
}

export const funnelColumns = `
  sum(p.state='done' AND r.outcome='completed' AND NOT q.partial AND NOT q.unreconciled
    AND NOT q.layout_errors AND NOT p.rejected AND q.cache_hits=0 AND q.requests>0) AS completeNetwork,
  sum(CASE WHEN h.ok IS NOT NULL THEN q.requests ELSE 0 END) AS httpMeasured, sum(h.ok) AS httpOk,
  count(f.retries) AS retrySupport, sum(f.retries) AS retries,
  sum(CASE WHEN q.cache_hits>0 THEN p.repeated ELSE 0 END) AS cacheHolds,
  sum(CASE WHEN q.cache_hits=0 THEN p.repeated ELSE 0 END) AS storageRepeats,
  count(f.unique_ids) AS displaySupport, sum(f.unique_ids) AS uniqueIds, sum(f.duplicate_ids) AS duplicateIds,
  sum(f.visible) AS visibleRows, sum(f.grouped) AS groupedMembers, sum(f.omitted) AS omittedByLimit,
  sum(abs(q.source_rows-q.extraction_rejected-q.duplicates-q.capped-q.raw_received)) AS extractionGap,
  sum(abs(q.raw_received-q.normalization_rejected-p.normalized)) AS normalizationGap,
  sum(abs(p.normalized-p.rejected-p.observed-p.repeated)) AS storageGap, sum(f.residual) AS displayGap`;

export function funnelSummary(row: Record<string, unknown>) {
  const value = (key: string) => Number(row[key] ?? 0);
  const optional = (key: string) => row[key] == null ? null : Number(row[key]);
  return {
    completeNetwork: value('completeNetwork'), httpMeasured: value('httpMeasured'), httpOk: optional('httpOk'),
    retrySupport: value('retrySupport'), retries: optional('retries'),
    cacheHolds: value('cacheHolds'), storageRepeats: value('storageRepeats'),
    displaySupport: value('displaySupport'), uniqueIds: optional('uniqueIds'), duplicateIds: optional('duplicateIds'),
    visibleRows: optional('visibleRows'), groupedMembers: optional('groupedMembers'), omittedByLimit: optional('omittedByLimit'),
    extractionGap: value('extractionGap'), normalizationGap: value('normalizationGap'),
    storageGap: value('storageGap'), displayGap: optional('displayGap'),
  };
}
