import assert from 'node:assert/strict';
import test from 'node:test';
import { inventory } from '../src/components/audit/inventory.js';
import { loadReferences } from '../src/components/snapshot.js';

const rows = loadReferences();
test('PC-82 preserves literal labels and source-scoped model IDs', () => {
  const groups = inventory(rows);
  assert.equal(groups.reduce((n,g) => n + g.rows, 0), 18552);
  assert.equal(groups.reduce((n,g) => n + g.missingMaker, 0), 154);
  const laptops = groups.find(g => g.group === 'laptop')!;
  assert.equal(laptops.rowsWithBase, 6514);
  assert.equal(laptops.bases, 5775);
  assert.equal(laptops.sharedBases.reduce((s,b) => s + b.count - 1, 0), 739);
  const sample = ['ACME', 'Acme', undefined, '__proto__'].map((maker,i) => ({
    ...rows[0]!, id: 'id-' + i, name: 'reused', maker, base: 'shared',
  }));
  const group = inventory(sample).find(g => g.rows)!;
  assert.deepEqual(group.makers.map(m => m.maker), [null, 'ACME', 'Acme', '__proto__']);
  assert.equal(group.bases, 1);
  assert.equal(group.missingMaker, 1);
});

import { fieldsByMaker } from '../src/components/audit/fields.js';

test('PC-82 counts each defined field once and retains the empty citation stratum', () => {
  const sample = [
    { maker: 'A', fields: { zero: 0, flag: false, list: [1,2], ports: { usb: 2 } }, citations: [] },
    { maker: 'A', fields: {}, citations: ['https://example.org'] },
    { maker: 'B', fields: { flag: false }, citations: [] },
  ].map((r,i) => ({ ...rows[0]!, ...r, id: String(i) }));
  const group = fieldsByMaker(sample).find(g => g.rows)!;
  assert.equal(group.cells.present, 5);
  assert.equal(group.cells.possible, 12);
  assert.deepEqual(group.unmapped, ['flag','list','ports','zero']);
  const [a,b] = group.makers;
  assert.ok(a!.fields.every(f => f.fraction === 0.5 && f.cited.fraction === 0 && f.uncited.fraction === 1));
  assert.ok(b!.fields.every(f => f.cited.fraction === null));
  assert.equal(b!.fields.find(f => f.key === 'list')!.missing, 1);
});

import { census, gaps } from '../src/components/audit/report.js';
test('PC-82 reconciles pinned, separate part, system and standard denominators deterministically', () => {
  const { editions, totals, parts, systems, standards, groups } = census();
  assert.equal(parts.length, 31);
  assert.equal(systems.length, 19);
  assert.equal(parts.filter(p => p.cells.fraction !== null).length, 8);
  assert.equal(systems.filter(s => s.cells.fraction !== null).length, 1);
  assert.equal(standards.length, 4);
  assert.equal([...parts,...systems,...standards].reduce((n,p) => n + p.records, 0), 18552);
  assert.equal(totals.identityOnly, 2298);
  assert.equal(totals.cells.present, 128348);
  assert.equal(totals.cells.possible, 276528);
  assert.equal(totals.mappedCells, 41967);
  assert.ok(editions.every(e => /^[a-f0-9]{64}$/.test(e.manifestSha256)));
  for (const g of groups) for (const f of g.fields) {
    assert.equal(g.makers.reduce((s,m) => s + m.fields.find(k => k.key === f.key)!.present, 0), f.present);
  }
  assert.deepEqual(gaps([...rows].reverse()), { totals, parts, systems, standards, groups });
});
