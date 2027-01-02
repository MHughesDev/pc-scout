import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { readEvidence, storedLifecycle } from './freshness.js';
import type { Snapshot } from './identity.js';
import { declaredLabel, destinations } from './makers/declarations.js';
import { relationships } from './makers/relationships.js';

export const dimensions = ['manufacturer','brand','market','origin','destination'] as const;
export type PopulationRequest = {
  dimension: typeof dimensions[number];
  token: string;
  cursor?: string;
  provider?: string;
  category?: string;
};
export type PopulationScan = PopulationRequest & { asOfMs: number; afterLabel: string };
const pageSize = 20;
type Trace = {id:string; version:number; related:string; source:string; listings:number; observations:number};
function bucket(label: string) {
  return { label, products: 0, listings: 0, verified: 0, observations: 0, invalidDates: 0, priorProduct: 0, evidence: [] as Trace[] };
}
type Bucket = ReturnType<typeof bucket>;
function result({ priorProduct: _, ...counts }: Bucket) { return counts; }

function groups(data: Snapshot, dimension: PopulationRequest['dimension']) {
  if (dimension === 'destination') return data.shipping === 'pickup' ? [] : destinations(data.destinations) ?? [];
  if (dimension === 'origin') return destinations([data.country]) ?? [];
  const label = declaredLabel(dimension === 'market' ? data.region : data[dimension]);
  return label ? [label] : [];
}

// Relationships are dated review aids. Count each matching edge separately
// without assigning the observation or product to its related maker.
function trace(group: Bucket, data: Snapshot, ms: number, latest: boolean) {
  if (!data.category || data.kind !== 'part') return;
  const day = new Date(ms).toISOString().slice(0,10);
  for (const edge of relationships({label:group.label,day,category:data.category,region:data.region,
      mpn:data.identifiers?.mpn}).edges) {
    let entry = group.evidence.find(v=>v.id===edge.id && v.version===edge.version);
    if (!entry) {
      entry = {id:edge.id,version:edge.version,source:edge.source,related:edge.related,listings:0,observations:0};
      group.evidence.push(entry);
    }
    entry.observations++;
    if (latest) entry.listings++;
  }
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
    const labels = groups(data,query.dimension);
    if (!labels.length) add(unknown);
    for (const label of labels) {
      const b = select(label);
      if (b) {
        add(b);
        if (valid && query.dimension === 'brand') trace(b,data,ms,latest);
      }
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
