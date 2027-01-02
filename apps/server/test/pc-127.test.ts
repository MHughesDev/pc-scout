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

import { hostChecks } from '../src/components/qualified/peripherals.js';
test('input, microphone, headset, speakers and sound card each need the applicable host facts', () => {
  const devices: Peripheral[] = [
    { ...base, category: 'keyboard', layout: 'ANSI', switchType: 'Red', receiver: 'included' },
    { ...base, category: 'mouse', sensor: 'M1', receiver: 'absent' },
    { ...base, category: 'microphone', inputPowerV: 48 },
    { ...base, category: 'headset', impedanceOhm: 32, channels: '2.0', receiver: 'unneeded' },
    { ...base, category: 'speakers', impedanceOhm: 8, channels: '2.0', passive: true },
    { ...base, category: 'sound_card', channels: '2.0', sampleRateKHz: 48 },
  ];
  const host = { connection: 'USB', layout: 'ANSI', switchType: 'Red', sensor: 'M1', receiverPresent: true,
    inputPowerV: 48, supportedOhm: [32,8], channels: '2.0', sampleRateKHz: 48, amplifier: true };
  for (const device of devices) {
    assert.ok(Object.values(hostChecks(device,host)).every(v => v === true), device.category);
    assert.ok(Object.values(hostChecks(device,{})).includes(undefined));
    assert.equal(hostChecks(device,{ ...host, connection: 'TRS' }).connection, false);
  }
  assert.equal(hostChecks(devices[1]!,{ ...host, receiverPresent: false }).receiver, false);
  assert.equal(hostChecks(devices[2]!,{ ...host, inputPowerV: 5 }).inputPowerV, false);
  assert.equal(hostChecks(devices[4]!,{ ...host, amplifier: false }).amplifier, false);
});
