import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, ids, loadSnapshots, validate } from '../src/energy/snapshot.js';

const releases = loadSnapshots();
test('seven licensed EPA publications retain source identifiers, units and conditional blanks', () => {
  assert.deepEqual(releases.map(s => s.rows.length), [1870, 3027, 878, 452, 96, 86, 2853]);
  const records = releases.flatMap(s => s.rows);
  assert.equal(new Set(records.map(row => row.pd_id)).size, 9262);
  assert.equal(records.filter(r => r.markets.includes('United States')).length, 9107);
  assert.equal(records.reduce((n, row) => n + Object.keys(row).length, 0), 384723);
  assert.equal(releases.reduce((n, s) => n + s.rows.length * s.fields.length, 0), 572416);
  assert.ok(releases[2]!.fields.some(f => f.label === 'Apparent Output Power Rating Minimum Configuration (VA)'));
  assert.ok(releases[2]!.fields.some(f => f.label === 'Active Output Power Rating Minimum Configuration (W)'));
  assert.ok(releases.every(s => s.source.updated.startsWith('2027-01-01T')));
});

test('corruption, changed source, ambiguous identities, invalid fields and possible truncation fail closed', () => {
  const s = releases[0]!, id = ids[0]!, row = s.rows[0]!;
  assert.throws(() => decode(id, Buffer.from('bad'), { records: 1, sha256: '0'.repeat(64) }), /checksum/);
  for (const change of [{ license: 'other' }, { id: ids[1] }, { responseDate: '2000-01-01T00:00:00.000Z' }]) {
    assert.throws(() => validate(id, { ...s, source: { ...s.source, ...change } }));
  }
  for (const rows of [[], [row, row], Array(10_000).fill(row)]) assert.throws(() => validate(id, { ...s, rows }));
  for (const change of [{ pd_id: '' }, { brand_name: ' ' }, { model_number: 'ab\x00cd' }, { unknown: 'y' },
    { system_memory_ram_gb: 'one' }, { date_certified: '2025-02-31T00:00:00.000' }]) {
    assert.throws(() => validate(id, { ...s, rows: [{ ...row, ...change }] }));
  }
});

import { localServer } from '../src/access.js';
import { registerEnergy, referenceBook } from '../src/energy/routes.js';
const book = referenceBook(releases);

test('field denominators remain publication-wide when search, region and pagination narrow the results', () => {
  const query = { dataset: 'qbg3-d468', q: 'dell IPS', us: true } as const;
  const first = book(query)!, second = book({ ...query, offset: 15 })!;
  assert.equal(first.items.length, 15);
  assert.equal(new Set([...first.items, ...second.items].map(i => i.row.pd_id)).size, 30);
  assert.deepEqual(first.fields, book({ dataset: query.dataset })!.fields);
  assert.equal(first.fields.length, 44);
  assert.equal(first.fields.find(f => f.key === 'upc')?.populated, 1419);
  assert.equal(first.publications.find(p => p.id === query.dataset)?.records, 3027);
  assert.equal(book({ us: true })!.total, 9107);
  assert.equal(book({ offset: 9261 })!.items.length, 1);
  assert.equal(book({ q: 'NO-SUCH-BRAND-XYZ-99' })!.total, 0);
  assert.equal(book({ dataset: 'qifb-fcj2' })!.fields.find(f => f.key === 'upc')?.populated, 0);
});

test('valid competing aliases survive, invalid tokens never enter exact GTIN lookup', () => {
  assert.deepEqual(book({})!.codes, { distinct: 21164, shared: 807, withCode: 3543, multiple: 1165, rejected: 389 });
  const result = book({ gtin: '00884116464679' })!;
  assert.equal(result.total, 3);
  assert.ok(result.items.every(i => i.shared === 1 && i.dataset === 'n8cx-m62r'));
  assert.equal(book({ gtin: '496131199422' }), undefined);
  assert.equal(book({ q: '3419046', gtin: '884116464679' })!.items[0]!.shared, 1);
  assert.ok(book({ dataset: '3uec-2gqf' })!.items.every(i => !i.valid));
});

test('local API scopes queries, rejects invalid controls and preserves source evidence', async t => {
  const app = localServer();
  t.after(() => app.close());
  registerEnergy(app);
  const get = (params: string) => app.inject('/api/specifications?' + params);
  const response = await get('us=true&dataset=rxdj-2c88&q=Ryzen');
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  const page = response.json();
  assert.ok(page.total > 0);
  assert.equal(page.publications[0].source, 'https://data.energystar.gov/resource/rxdj-2c88.json?$limit=10000');
  assert.ok(page.items.every((item: any) => item.row.markets.includes('United States')));
  for (const input of ['dataset=__proto__', 'offset=-1', 'offset=90000', 'gtin=abc', 'q=' + 'a'.repeat(121)]) {
    assert.equal((await get(input)).statusCode, 400);
  }
});
