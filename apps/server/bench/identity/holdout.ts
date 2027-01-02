import { createHash } from 'node:crypto';
import { PART_CATEGORIES, type PartCategory } from '@pc-scout/core';

type EvidenceKey = 'mpn' | 'brand' | 'gtin' | 'upc' | 'ean' | 'revision' | 'model';
export interface Item {
  id: string;
  provider: string;
  seller: string;
  family: string;
  category: PartCategory;
  condition: 'new' | 'used' | 'refurbished' | 'unknown';
  title: string;
  evidence: Partial<Record<EvidenceKey, string>>;
}
export interface Candidate {
  left: Item;
  right: Item;
  split: 'development' | 'holdout';
  frame: 'candidate' | 'near_miss' | 'retrieval';
  retrieved: boolean;
}
export interface Manifest {
  version: 1;
  source: string;
  edition: string;
  permitted: true;
  expires: number;
  seed: string;
  rows: Candidate[];
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const opaque = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{2,64}$/.test(v);
function requireValid(v: unknown): asserts v {
  if (!v) throw new Error('Invalid or unauthorized private evaluation input');
}
const keys = ['brand','mpn','gtin','upc','ean','revision','model'];
function validateItem(item: Item) {
  requireValid(item && Object.keys(item).every(k => ['id','provider','seller','family','category','condition','title','evidence'].includes(k)));
  requireValid([item.id,item.provider,item.seller,item.family].every(opaque) && PART_CATEGORIES.includes(item.category) &&
    ['new','used','refurbished','unknown'].includes(item.condition));
  const safe = (s: unknown, n: number) => typeof s === 'string' && s.trim() && s.length <= n &&
    !/[@<>\x00-\x1f]|:\/\/|(?:[A-Z0-9]{5}-){4}[A-Z0-9]{5}/i.test(s);
  requireValid(safe(item.title, 300) && item.evidence && typeof item.evidence === 'object' && !Array.isArray(item.evidence) &&
    Object.entries(item.evidence).every(([k,v]) => keys.includes(k) && safe(v,96)));
}

function stratum(row: Candidate) {
  const pair = (select: (i: Item) => string) => [select(row.left), select(row.right)].sort().join('/');
  return [row.frame, pair(i => i.category), pair(i => i.provider), pair(i => i.condition),
    pair(i => i.evidence.gtin || i.evidence.upc || i.evidence.ean ? 'barcode' :
      i.evidence.mpn && i.evidence.brand ? 'maker-mpn' : 'other')].join('|');
}

/** Candidate selection precedes adjudication. Every family, seller and item
 * is confined to one side of the development/holdout boundary. */
export function freeze(input: Manifest, perCell = 10, now = Date.now()) {
  requireValid(input && input.version === 1 && input.permitted === true && Number.isSafeInteger(input.expires) &&
    input.expires > now && [input.source,input.edition,input.seed].every(opaque) &&
    Array.isArray(input.rows) && input.rows.length > 0 && input.rows.length <= 5000 &&
    Number.isInteger(perCell) && perCell >= 1 && perCell <= 100);
  const seen = new Set<string>(), split = new Map<string,string>(), signatures = new Map<string,string>();
  const eligible = input.rows.flatMap(row => {
    requireValid(row && ['development','holdout'].includes(row.split) &&
      ['candidate','near_miss','retrieval'].includes(row.frame) && typeof row.retrieved === 'boolean');
    for (const item of [row.left,row.right]) {
      validateItem(item);
      const key = item.provider + '/' + item.id;
      const signature = hash(item);
      requireValid(!signatures.has(key) || signatures.get(key) === signature);
      signatures.set(key, signature);
      for (const group of ['item/' + key, 'family/' + item.family, 'seller/' + item.seller]) {
        requireValid(!split.has(group) || split.get(group) === row.split);
        split.set(group, row.split);
      }
    }
    const ids = [row.left,row.right].map(i => i.provider + '/' + i.id).sort();
    const id = hash([input.seed, ids]);
    requireValid(!seen.has(id) && ids[0] !== ids[1] && row.left.provider !== row.right.provider);
    seen.add(id);
    return row.split === 'holdout' ? [{ id, stratum: stratum(row), row }] : [];
  }).sort((a,b) => a.id.localeCompare(b.id));
  const counts = new Map<string, number>();
  const sample = eligible.filter(pair => {
    const n = counts.get(pair.stratum) ?? 0;
    counts.set(pair.stratum, n + 1);
    return n < perCell;
  });
  requireValid(sample.length <= 1000);
  const pin = hash([input, perCell, sample.map(p => p.id)]);
  return { pin, source: input.source, edition: input.edition, expires: input.expires, frame: input.rows.length,
    eligible: eligible.length, sample: structuredClone(sample), counts: Object.fromEntries(counts) };
}

export type Frozen = ReturnType<typeof freeze>;

type Label = 'same' | 'different' | 'insufficient';
export interface Judgment {
  pair: string;
  reviewer: string;
  outcome: Label;
  support: EvidenceKey[];
}
export interface Panel { pin: string; judgments: Judgment[] }

/** Only for local reviewers. Hide retrieval, membership, seller, provider,
 * predictions, cohort and prior judgments. */
export function packets(set: Frozen, now = Date.now()) {
  requireValid(set.expires > now);
  const view = ({ title, category, condition, evidence }: Item) => ({ title, category, condition, evidence });
  return { pin: set.pin, pairs: set.sample.map(({id,row}) => {
    const first = view(row.left), second = view(row.right);
    return { pair: id, items: parseInt(id.slice(0,2),16) % 2 ? [first,second] : [second,first] };
  }) };
}

export function adjudicate(set: Frozen, panel: Panel, now = Date.now()) {
  requireValid(set.expires > now && set.pin === panel.pin && Array.isArray(panel.judgments) &&
    panel.judgments.length <= 5000);
  const byId = new Map(set.sample.map(p => [p.id, p]));
  const votes = new Map<string, Map<string, Label>>();
  for (const j of panel.judgments) {
    const pair = byId.get(j.pair);
    requireValid(pair && opaque(j.reviewer) && ['same','different','insufficient'].includes(j.outcome));
    const reviewers = votes.get(j.pair) ?? new Map<string, Label>();
    requireValid(!reviewers.has(j.reviewer) && Array.isArray(j.support) &&
      new Set(j.support).size === j.support.length && j.support.every(k => keys.includes(k) &&
        Object.hasOwn(pair.row.left.evidence,k) && Object.hasOwn(pair.row.right.evidence,k)));
    if (j.outcome !== 'insufficient') requireValid(j.support.some(k => k !== 'brand'));
    reviewers.set(j.reviewer, j.outcome);
    votes.set(j.pair, reviewers);
  }
  return set.sample.map(pair => {
    const reviewers = votes.get(pair.id) ?? new Map();
    const labels = new Set<Label>(reviewers.values());
    const unresolved = reviewers.size < 2 ? 'pending' : labels.size > 1 ? 'disagreed' :
      labels.has('insufficient') ? 'insufficient' : null;
    return { ...pair, reviews: reviewers.size, unresolved, label: unresolved ? null : [...labels][0]! };
  });
}
