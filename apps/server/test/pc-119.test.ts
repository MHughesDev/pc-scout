import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundled, readEdition, validate } from '../src/components/snapshot.js';

test('the reviewed pins authenticate attribution, manifests and withheld variants', () => {
  const api = readEdition(bundled, 'techapi'), fuel = readEdition(bundled, 'techfuel');
  assert.deepEqual([api.pin.records, fuel.pin.records], [18426, 126]);
  const monitors = api.rows.filter(row => row.group === 'monitor');
  assert.equal(monitors.length, 209);
  const refused = { ...monitors[0]!, variant: { source_dataset: 'amazon-monitor-durjoychandrapaul', source_row: 1 } };
  assert.throws(() => validate('techapi', [refused]), /variant/);
  assert.throws(() => validate('techfuel', [{ ...fuel.rows[0]!, surprise: 'extra' }]), /metadata/);
});

import { compareEdition, preview } from '../src/components/edition.js';

test('the rebuilt pair has no gain and preserves all fifteen groups', () => {
  const { editions } = preview(bundled);
  assert.deepEqual(editions.map(e => [e.unchangedGroups, e.cells, e.totals]), [18426, 126].map((n, i) => [
    i ? 7 : 8, { unchanged: i ? 698 : 127650, added: 0, revised: 0, removed: 0 },
    { unchanged: n, added: 0, revised: 0, removed: 0 },
  ]));
});

test('removed IDs, changed metadata, zero values, arrays and schema changes remain distinguishable', () => {
  const { rows } = readEdition(bundled, 'techfuel');
  const next = structuredClone(rows);
  const first = next[0]!;
  first.fields.cores = 0;
  first.fields.supported_chipsets = ['changed'];
  first.fields.threads = 'changed type';
  next[1]!.name += ' rev. 2';
  next.pop();
  const diff = compareEdition('techfuel', rows, next);
  assert.equal(diff.compatible, false);
  assert.equal(diff.totals.revised, 2);
  assert.equal(diff.totals.removed, 1);
  assert.equal(diff.cells.revised, 3);
  assert.deepEqual(diff.groups[0]!.drift, ['threads:string']);
  assert.deepEqual(diff.groups.at(-1)!.removed, [rows.at(-1)!.id]);
  assert.deepEqual(compareEdition('techfuel', rows, [...rows].reverse()).unchangedGroups, 7);
});
