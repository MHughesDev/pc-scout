import assert from 'node:assert/strict';
import { normalizeListing } from '@pc-scout/core';

const source = 'mixed-synthetic';
const sources = new Set([source]);
const batch = 250;
const seed = Date.UTC(2026, 0, 1);
const template = normalizeListing({
  externalId: 'seed', url: 'https://sandbox.merchant.org/kit/seed',
  title: 'Synthetic DDR5 32GB 2x16GB desktop memory', price: 125, category: 'memory',
  structured: { brand: 'Synthetic Maker' }, identifiers: { mpn: 'SYN-00000000' },
}, { provider: { id: source, tier: 'T1', name: source, region: 'US' }, kind: 'part' });
assert.ok(template);

// 25 new MPNs per cohort × 10 distinct source IDs per MPN × 10 visits.
// The same index yields the identical request even after a process restart.
export function mixedRun(index) {
  assert.ok(Number.isSafeInteger(index) && index >= 0);
  const start = seed + index * 1000;
  const fetchedAt = new Date(start).toISOString();
  const rows = Array.from({ length: batch }, (_, offset) => {
    const offer = Math.floor(index / 10) * batch + offset;
    const mpn = 'SYN-' + String(Math.floor(offer / 10)).padStart(8, '0');
    const externalId = 'kit-' + offer;
    return {
      ...template, id: source + ':' + externalId, externalId, fetchedAt,
      url: 'https://sandbox.merchant.org/kit/' + externalId, identifiers: { mpn },
      title: template.title + ' ' + mpn, price: { ...template.price, amount: 100 + (offer % 10) + index % 10 },
      specs: { ...template.specs, mpn, attributes: { ...template.specs.attributes, 'product.mpn': mpn } },
    };
  });
  return {
    mode: 'live', kind: 'part', startedMs: start, finishedMs: start + 1, outcome: 'completed',
    id: 'mixed-' + index, batches: new Map([[source, rows]]), providers: [{
      providerId: source, name: source, tier: 'T1', cost: 'free_open', state: 'done',
      elapsedMs: 1, kept: batch, postFiltered: 0, rawReceived: batch, rejected: 0, fetched: batch, pages: 1,
    }],
  };
}
