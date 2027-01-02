import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identity, peripheralKey, type Peripheral } from '../src/components/qualified/peripherals.js';

const base = { mpn: 'X100', sku: 'X100-US', region: 'US', revision: 'A', section: 'support', kind: 'device' as const,
  connection: 'USB' };
test('map device-only SKUs within an exact regional layout and a single category', () => {
  const item: Peripheral = { ...base, category: 'keyboard', layout: 'ANSI' };
  assert.ok(identity({ ...item }, 'keyboard'));
  assert.notEqual(peripheralKey(item), peripheralKey({ ...item, layout: 'ISO' }));
  assert.notEqual(peripheralKey(item), peripheralKey({ ...item, region: 'GB' }));
  for (const patch of [{ kind: 'accessory' }, { layout: '' }, { sku: '' }, { sensor: 'X100' }, { category: 'mouse' }]) {
    assert.ok(!identity({ ...item, ...patch }, 'keyboard'));
  }
});
