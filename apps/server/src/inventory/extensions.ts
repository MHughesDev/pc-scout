import type { DatabaseSync } from 'node:sqlite';

// Extensions are installed independently of inventory user_version. Never create
// missing ones during offline maintenance or interpolate catalog-supplied names.
const observations = ['valuation_sales_v1', 'valuation_quotes_v1', 'valuation_references_v1', 'valuation_order_lines_v1'];
const all = ['source_funnel_v1', 'source_quarantine_v1', ...observations, 'valuation_orders_v1', 'valuation_settlements_v1', 'valuation_fx_v1', 'valuation_live_fx_v1', 'benchmarks_v1', 'archive_seal', 'scheduled_priorities_v1', 'scheduled_pages_v1', 'scheduled_pages_v2'];

const jobs = ['scheduled_jobs_v1', 'scheduled_attempts_v1'];

export function inventoryExtensions(db: DatabaseSync, scope: 'all' | 'observations') {
  const installed = db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name=? COLLATE NOCASE");
  return (scope === 'all' ? [...all, ...jobs] : observations).filter(table => installed.get(table));
}
