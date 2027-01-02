import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewDistribution, quantityQuote, restocks } from '../src/transports/distribution/index.js';

const observedAt = '2027-01-01T10:00:00Z';
const later = '2027-01-01T11:00:00Z';
const now = Date.parse(later);
const item = { manufacturer: 'Lab', mpn: 'Part-01', sku: 'Seller-1', packaging: 'cut tape',
  minimum: 2, multiple: 1, leadDays: 14, stock: 0, stockAt: observedAt,
  breaks: [{ from: 2, usd: '1.2345' }, { from: 10, usd: '0.123456' }, { from: 50, usd: '0.01' }] };
const slice = { version: 1, source: 'mouser-us', rights: 'comparison-and-history', until: '2027-02-01T00:00:00Z',
  region: 'US', currency: 'USD', revision: 'release-1', observedAt, parts: [item] };

test('quantity thresholds preserve sub-cent evidence and never price a unit below minimum', () => {
  const first = previewDistribution(slice, now).rows[0]!;
  const quote = (q: number) => quantityQuote(first, q, now, 3_600_000);
  assert.equal(quote(1), undefined);
  assert.equal(quote(2)?.unitUSD, '1.2345');
  assert.equal(quote(9)?.unitUSD, '1.2345');
  assert.equal(quote(10)?.unitUSD, '0.123456');
  assert.equal(quote(49)?.totalUSD, '6.049344');
  assert.equal(quote(50)?.unitUSD, '0.01');
  assert.equal(quote(50)?.enough, null);
  assert.equal(quote(50)?.ageMs, 3_600_000);
  assert.equal(first.leadDays, 14);
  assert.throws(() => quote(0));
  const reel = previewDistribution({ ...slice, parts: [{ ...item, multiple: 2, packaging: 'reel' }] }, now).rows[0]!;
  assert.equal(quantityQuote(reel, 9, now, 4_000_000), undefined);
  assert.equal(quantityQuote(reel, 10, now, 4_000_000)?.enough, false);
});

test('replay, contradictory SKU rows and malformed thresholds cannot increase orderable inventory', t => {
  const wire = t.mock.method(globalThis, 'fetch', async () => { throw Error('offline'); });
  const mixed = { ...slice, parts: [item, item, { ...item, sku: 'Seller-2', packaging: 'reel' },
    { ...item, multiple: 3 }, { ...item, breaks: [...item.breaks].reverse() }, { ...item, stockAt: later },
    { ...item, breaks: [{ from: 5, usd: '1.1' }], multiple: 2 }, { ...item, stock: -1 },
    { ...item, breaks: [{ from: 2, usd: '0.0000001' }] }] };
  const first = previewDistribution(mixed, now);
  assert.deepEqual(first.counts, { input: 9, rejected: 6, duplicates: 1, conflicts: 0,
    accepted: 2, distinctPackages: 2, breaks: 6 });
  assert.deepEqual(previewDistribution(mixed, now), first);
  assert.equal(previewDistribution({ ...slice, parts: [item, { ...item, stock: 10 }] }, now).counts.accepted, 0);
  for (const patch of [{ source: 'trustedparts' }, { source: 'digikey' }, { region: 'CA' },
    { currency: 'CAD' }, { observedAt: '2027-02-29T00:00:00Z' }, { until: later }, { rights: 'lookup-only' },
    { parts: Array(51).fill(item) }]) assert.throws(() => previewDistribution({ ...slice, ...patch }, now));
  assert.equal(wire.mock.callCount(), 0);
});

test('a dated package restock requires a new clock and enough on-hand stock', () => {
  const before = previewDistribution(slice, now);
  const after = (patch = {}) => previewDistribution({ ...slice, revision: 'release-2',
    observedAt: later, parts: [{ ...item, stock: 10, stockAt: later, ...patch }] }, now);
  assert.deepEqual(restocks(before, after()).map(r => r.sku), ['Seller-1']);
  assert.equal(quantityQuote(after().rows[0]!, 10, now, 1000)?.enough, true);
  for (const patch of [{ stockAt: observedAt }, { stock: 1 }, { packaging: 'reel' }, { mpn: 'Part-02' }])
    assert.equal(restocks(before, after(patch)).length, 0);
  assert.throws(() => restocks(before, before));
  assert.throws(() => restocks(after(), before));
});
