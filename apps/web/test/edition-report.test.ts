import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceRows } from '../src/lib/edition-report.js';

test('independent release failures keep the remaining coverage and never imply zero', async () => {
  const r = await referenceRows(async url => {
    assert.match(url, /^\/api\//);
    if (url.startsWith('/api/specifications/pci?')) return { coverage: { keys: 34, matched: 33, unknown: 1, ambiguous: 0 } };
    if (url.startsWith('/api/benchmarks/blender?')) return { available: false };
    throw Error('unavailable');
  });
  assert.ok(r.incomplete);
  assert.ok(r.missing.includes('/api/specifications/usb'));
  assert.equal(r.entries.find(([name]) => name?.startsWith('PCI ·'))?.[1], '34');
  assert.equal(r.entries.find(([name]) => name?.startsWith('USB ·'))?.[1], undefined);
  assert.equal(r.entries.find(([name]) => name === 'Blender · operator release')?.[2], 'No local release selected');
});

test('a retained-window omission suppresses unsupported gap claims and overlapping reports stay separate', async () => {
  const r = await referenceRows(async url => {
    if (url.startsWith('/api/market/catalog?')) return { total: 1, observations: 4, excluded: 0, omitted: 2,
      dates: ['2027-01-08', '2027-01-01'] };
    if (url.startsWith('/api/market/hdd-index?')) return { coverage: {
      cells: 22, dates: ['2027-01-03','2027-01-01'], medians: 21, lowComparisons: 0, conflicts: 1 } };
    if (url.startsWith('/api/benchmarks/blender?')) return { available: true,
      release: { eligible: 4000, published: '2027-01-01' }, comparison: { shared: 2000, changed: 1 } };
    throw Error();
  });
  assert.deepEqual(r.holes, ['HDDHunt 2027-01-02']);
  assert.equal(r.entries.find(([name]) => name === 'Blender · operator release')?.[1], '4,000');
  assert.equal(r.entries.find(([name]) => name === 'Blender · submissions')?.[1], '2,000');
});
