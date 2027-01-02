import type { DatabaseSync } from 'node:sqlite';
import { funnelColumns, funnelJoin, funnelSummary } from './source-funnel.js';
import { QUALITY_REASONS } from '@pc-scout/core';

// Require all facts in the same run. A network attempt followed by a
// cache-only hit in another run cannot establish a network match.
export const networkMatch = `r.outcome = 'completed' AND p.state = 'done' AND p.observed > 0 AND p.rejected = 0
    AND q.matched > 0 AND q.requests > 0 AND q.cache_hits = 0 AND q.unavailable < p.normalized
    AND q.partial = 0 AND q.layout_errors = 0 AND q.unreconciled = 0`;

// Every expression is a static, local column or predicate. Group within
// SQLite to avoid pulling an unbounded list of individual searches into JS.
const facts = {
  attempts: '1',
  successes: "p.state = 'done'",
  failures: "p.state <> 'done'",
  partial: 'q.partial',
  empty: "p.state = 'done' AND q.partial = 0 AND q.layout_errors = 0 AND q.source_rows = 0 AND q.unreconciled = 0",
  usableRuns: 'p.observed > 0',
  networkMatches: networkMatch,
  requests: 'q.requests',
  cacheHits: 'q.cache_hits',
  pages: 'p.pages',
  sourceRows: 'q.source_rows',
  extractionRejected: 'q.extraction_rejected',
  duplicates: 'q.duplicates',
  capped: 'q.capped',
  rawReceived: 'q.raw_received',
  rejected: 'q.normalization_rejected',
  normalized: 'p.normalized',
  unavailable: 'q.unavailable',
  postFiltered: 'q.post_filtered',
  matched: 'q.matched',
  observed: 'p.observed',
  storageRejected: 'p.rejected',
  repeated: 'p.repeated',
  layoutErrors: 'q.layout_errors',
  unreconciled: 'q.unreconciled',
};
const columns = Object.keys(facts) as (keyof typeof facts)[];
const aggregates = [
  ...columns.map(key => 'SUM(' + facts[key] + ') AS ' + key),
  ...QUALITY_REASONS.map(code => `SUM(json_extract(q.reasons, '$.${code}')) AS reason_${code}`),
].join(', ');

function summarize(row: Record<string, unknown> = {}) {
  const values = {} as Record<keyof typeof facts, number>;
  for (const field of columns) values[field] = Number(row[field] ?? 0);
  const reasons: Record<string, number> = {};
  for (const code of QUALITY_REASONS) {
    const n = Number(row['reason_' + code] ?? 0);
    if (n > 0) reasons[code] = n;
  }
  return { ...values, reasons, funnel: funnelSummary(row) };
}

export interface ProviderReport {
  provider: string;
  current: ReturnType<typeof summarize>;
  previous: ReturnType<typeof summarize>;
  notices: number | null;
  lastUsableMs: number | null;
  lastSuccessMs: number | null;
}

/** Two adjacent rolling windows ending at a common instant. Last timestamps
 * cover the union of the two windows. Older data never supplies a denominator. */
export function qualityReport(db: DatabaseSync, days = 7, asOfMs = Date.now()) {
  if (![1, 7, 30].includes(days)) throw new RangeError('Invalid quality window');
  const span = days * 86_400_000;
  const rows = db.prepare(`
    SELECT p.provider, (r.finished_ms > ?) AS recent, ${aggregates}, ${funnelColumns},
           MAX(CASE WHEN p.observed > 0 THEN r.finished_ms END) AS lastUsableMs,
           MAX(CASE WHEN p.state = 'done' THEN r.finished_ms END) AS lastSuccessMs
      FROM runs r
      JOIN provider_quality q ON q.run_id = r.id
      JOIN provider_runs p ON p.run_id = q.run_id AND p.provider = q.provider
      LEFT JOIN http_outcomes h ON h.run_id=q.run_id AND h.provider=q.provider
      ${funnelJoin(db)}
     WHERE r.finished_ms > ? AND r.finished_ms <= ?
     GROUP BY p.provider, recent
     ORDER BY p.provider, recent
  `).all(asOfMs - span, asOfMs - 2 * span, asOfMs);

  const notices = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='source_quarantine_v1'").get()
    ? new Map(db.prepare(`SELECT provider, count(*) AS n FROM source_quarantine_v1
        WHERE expires_ms>? GROUP BY provider`).all(asOfMs).map(r => [String(r.provider), Number(r.n)])) : null;
  const providers = new Map<string, ProviderReport>();
  for (const row of rows) {
    const provider = String(row.provider);
    const report: ProviderReport = providers.get(provider) ?? {
      provider, notices: notices ? notices.get(provider) ?? 0 : null, current: summarize(), previous: summarize(), lastUsableMs: null, lastSuccessMs: null,
    };
    report[row.recent ? 'current' : 'previous'] = summarize(row);
    if (row.lastUsableMs != null) report.lastUsableMs = Number(row.lastUsableMs);
    if (row.lastSuccessMs != null) report.lastSuccessMs = Number(row.lastSuccessMs);
    providers.set(provider, report);
  }
  return { days, asOfMs, providers: [...providers.values()] };
}
