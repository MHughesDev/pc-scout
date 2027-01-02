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
