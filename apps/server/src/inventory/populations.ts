import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { readEvidence, storedLifecycle } from './freshness.js';
import type { Snapshot } from './identity.js';
import { normalizeLabel } from './makers/relationships.js';

export const dimensions = ['market'] as const;
export type PopulationRequest = {
  dimension: typeof dimensions[number];
  token: string;
  cursor?: string;
  provider?: string;
  category?: string;
};
export type PopulationScan = PopulationRequest & { asOfMs: number; afterLabel: string };
const pageSize = 20;
function bucket(label: string) {
  return { label, products: 0, listings: 0, verified: 0, observations: 0, invalidDates: 0, priorProduct: 0 };
}
type Bucket = ReturnType<typeof bucket>;
function result({ priorProduct: _, ...counts }: Bucket) { return counts; }

function groups(data: Snapshot, _query: PopulationScan, _ms: number) {
  const region = normalizeLabel(data.region);
  return region && !['UNKNOWN','N/A','NONE','UNSPECIFIED'].includes(region) ? [region] : [];
}

// Visit linked offers in active product order. One previous ID per retained
// group suffices even when hundreds of listings refer to the same product.
// Read unlinked offers independently so absent decisions are counted too.
const joins = `CROSS JOIN observations s ON s.id=o.latest
  JOIN runs r ON r.id=s.run_id
  LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
  LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider`;
const columns = `o.provider,s.observed_ms,s.snapshot,${readEvidence}`;
export const linkedRows = `SELECT d.product_id,${columns}
  FROM product_decisions d INDEXED BY product_members
  CROSS JOIN offers o ON o.id=d.offer_id ${joins}
  WHERE d.active=1 AND d.product_id IS NOT NULL`;
const unlinkedRows = `SELECT NULL product_id,${columns} FROM offers o ${joins}
  LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1 WHERE d.product_id IS NULL`;
const historyRows = `SELECT o.provider,s.observed_ms,s.snapshot
  FROM observations s JOIN offers o ON s.offer_id=o.id WHERE o.latest<>s.id`;

export function scanPopulations(db: DatabaseSync, policy: FreshnessPolicy, query: PopulationScan) {
  const {asOfMs, afterLabel, provider, category} = query;
  const totals = bucket('All'), unknown = bucket('Unknown');
  const page = new Map<string,Bucket>();
  let largest = '', more = false;
  // A label evicted by 20 lower labels can never re-enter this page.
  // The next page scans the same pinned snapshot with a new exclusive key.
  function select(label: string) {
    if (label <= afterLabel) return;
    const existing = page.get(label);
    if (existing) return existing;
    if (page.size === pageSize) {
      more = true;
      if (label > largest) return;
      page.delete(largest);
      largest = [...page.keys()].reduce((a,b)=>a>b?a:b,label);
    } else if (label > largest) largest = label;
    const group = bucket(label);
    page.set(label, group);
    return group;
  }
  function count(row: Record<string,SQLOutputValue>, latest: boolean) {
    const data = JSON.parse(String(row.snapshot)) as Snapshot;
    const ms = Number(row.observed_ms);
    const valid = ms >= 0 && ms <= asOfMs;
    const verified = latest && storedLifecycle(data,row,ms,asOfMs,policy).state === 'verified_active';
    function add(b: Bucket) {
      if (valid) b.observations++;
      else b.invalidDates++;
      if (!latest) return;
      b.listings++;
      if (verified) b.verified++;
      if (row.product_id != null && b.priorProduct !== row.product_id) {
        b.priorProduct = Number(row.product_id);
        b.products++;
      }
    }
    add(totals);
    const labels = groups(data, query, ms);
    if (!labels.length) add(unknown);
    for (const label of labels) {
      const b = select(label);
      if (b) add(b);
    }
  }
  const filters = (provider ? ' AND o.provider=?' : '') +
    (category ? " AND (CASE WHEN s.kind='pc' THEN 'pc' ELSE coalesce(s.category,'unknown') END)=?" : '');
  const args = [provider,category].filter((v): v is string => !!v);
  db.exec('BEGIN');
  try {
    for (const row of db.prepare(linkedRows+filters+' ORDER BY d.product_id').iterate(...args)) count(row,true);
    for (const row of db.prepare(unlinkedRows+filters).iterate(...args)) count(row,true);
    for (const row of db.prepare(historyRows+filters).iterate(...args)) count(row,false);
  } finally { db.exec('ROLLBACK'); }
  return {asOfMs, totals:result(totals), unknown:result(unknown), afterLabel:more?largest:null,
    groups:[...page.keys()].sort().map(label=>result(page.get(label)!))};
}
