import test from 'node:test';
import assert from 'node:assert/strict';
import { localServer } from '../src/access.js';
import { decodeGroups, registerStorageModels, storageIndex } from '../src/storage-models/routes.js';

const index = storageIndex();
const { coverage, total } = index({});

test('source reports reconcile per publication class without treating overlap as new evidence', () => {
  assert.equal(coverage.license, 'CC BY 4.0');
  assert.deepEqual([total, coverage.evidence, coverage.raw, coverage.conflictKeys, coverage.conflictRows,
    coverage.duplicates, coverage.excluded], [7999, 229467, 277750, 437, 1228, 3, 47052]);
  assert.deepEqual([coverage.makers.length, coverage.sizes.length, coverage.multiSizeLabels], [214, 104, 420]);
  const rows = Array.from({ length: Math.ceil(total / 25) }, (_, i) => index({ offset: i * 25 }).items).flat();
  assert.equal(new Set(rows.map(r => [r.kind, r.maker, r.model, r.size].join('|'))).size, total);
  assert.ok(rows.every(r => r.reports >= 2 && !/\b[a-f0-9]{12}\b/i.test(r.model) &&
    Object.keys(r).sort().join() === 'kind,maker,model,reports,size,sizeCount'));
  for (const entry of coverage.classes) {
    assert.equal(index({ kind: entry.kind }).total, entry.groups);
    assert.equal(rows.filter(r => r.kind === entry.kind).reduce((n, r) => n + r.reports, 0), entry.evidence);
    assert.equal(entry.raw, entry.conflictRows + entry.duplicates + entry.excluded + entry.evidence);
  }
});

test('source labels stay distinct across capacities even after filtering', () => {
  const query = { maker: 'Samsung', q: '970  evo PLUS' };
  const variants = index(query).items;
  assert.equal(variants.length, 4);
  assert.ok(variants.every(r => r.sizeCount === 4));
  assert.equal(index({ ...query, kind: 'HDD' }).total, 0);
  assert.deepEqual(index({ ...query, size: '500 GB' }).items, [
    { maker: 'Samsung', model: 'SSD 970 EVO Plus', kind: 'NVMe', size: '500 GB', reports: 1213, sizeCount: 4 },
  ]);
});

test('fail closed on release damage, invalid labels, extra fields, singletons and duplicate groups', () => {
  const ok = ['Test', 'Drive A2', '500 GB', 2];
  for (const row of [[...ok, 'extra'], ['', ...ok.slice(1)], ['Test', '...', '1 TB', 2],
    ['Test', 'Drive A2', '500', 2], ['Test', 'Drive A2', '500 GB', 1]]) {
    assert.throws(() => decodeGroups('HDD', JSON.stringify(row)), /Invalid storage/);
  }
  assert.throws(() => decodeGroups('HDD', JSON.stringify(ok) + '\n' + JSON.stringify(ok)), /duplicate/);
  const copy = structuredClone(coverage);
  copy.classes[0]!.sha256 = '0'.repeat(64);
  assert.throws(() => storageIndex(copy), /checksum/);
  assert.throws(() => storageIndex({ ...coverage, license: 'unknown' }), /publication/);
  copy.classes[0] = { ...coverage.classes[0]!, evidence: 0 };
  assert.throws(() => storageIndex(copy), /reconciliation/);
});

test('storage reference API paginates local evidence only and validates filters', async t => {
  const app = localServer();
  t.after(() => app.close());
  registerStorageModels(app);
  const get = (query: string) => app.inject('/api/storage-models?' + query);
  const first = await get('');
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.deepEqual(first.json(), index({}));
  assert.deepEqual((await get('kind=HDD&offset=25')).json(), index({ kind: 'HDD', offset: 25 }));
  assert.equal((await get('kind=SSD&offset=9999')).json().items.length, 0);
  assert.equal((await get('q=970+evo+plus&maker=Samsung&size=1+TB')).json().total, 1);
  for (const query of ['offset=-1', 'kind=SATA', 'size=123', 'maker=' + 'a'.repeat(10), 'q=' + 'a'.repeat(101)]) {
    assert.equal((await get(query)).statusCode, 400);
  }
});
