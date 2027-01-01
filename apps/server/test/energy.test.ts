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
