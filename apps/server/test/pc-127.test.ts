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

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { peripherals, assessPeripheral } from '../src/components/qualified/peripherals.js';
import { importTable, type Permission } from '../src/components/qualified/table.js';
test('recording and pass-through modes do not combine rate, codec or resolution', t => {
  for (const category of ['webcam','capture_card'] as const) {
    const dir = mkdtempSync(join(tmpdir(), 'pc-127-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'data.json');
    const full = { width: 3840, height: 2160, fps: 30, codec: 'MJPEG' };
    const fast = { width: 1920, height: 1080, fps: 60, codec: 'NV12' };
    const passthrough = { ...full, fps: 60 };
    const row = { ...base, category, capture: [full,fast], ...(category === 'capture_card' && { passthrough: [passthrough] }) };
    const grant: Permission = { source: 'https://av.example/data', maker: 'Vendor', edition: 'fixture',
      attribution: 'AV', license: 'fixture', category, approvedMs: 1, observedMs: 1, verifiedMs: 2, expiresMs: 10,
      uses: ['local-review','compatibility'], parts: [{ mpn: base.mpn, revision: base.revision, section: base.section }],
      fields: [category === 'webcam' ? 'webcam.width' : 'capture_card.captureMode'], columns: Object.keys(row) };
    writeFileSync(path,JSON.stringify([row]));
    importTable(peripherals,dir,grant,path,3,importTable(peripherals,dir,grant,path,3));
    const assess = (mode?: typeof full, purpose: 'capture' | 'passthrough' = 'capture') =>
      assessPeripheral(dir, row, { mode, purpose, connection: 'USB' }, 3);
    assert.equal(assess(full).status, 'compatible');
    assert.equal(assess(passthrough).status, 'incompatible');
    assert.equal(assess({ ...full, codec: 'NV12' }).status, 'incompatible');
    assert.equal(assess(passthrough,'passthrough').status, category === 'webcam' ? 'unknown' : 'compatible');
    assert.equal(assess().status, 'unknown');
  }
});

import { facetsForQuery, hardwareFields, normalizeListing, passesQuery } from '@pc-scout/core';
import { validateQuery } from '../src/saved/validation.js';

test('PC-127 preserves structured units and saved predicates', () => {
  const examples = [["keyboard","peripheral.layout","ANSI"],["mouse","peripheral.dpi",1200],["microphone","microphone.xlr",true],["headset","headset.impedance",32],["speakers","speakers.rmsW",40],["webcam","webcam.width",1920],["sound_card","sound_card.bitDepth",16],["capture_card","capture_card.inputs",2]] as const;
  for (const [category,field,value] of examples) {
    const listing = normalizeListing({ title: 'Expansion board', category, price: 20,
      externalId: 'card', url: 'https://shop.example/card', structured: { [field]: value } },
      { kind: 'part', provider: { name: 'Example', id: 'mock', tier: 'T1' } })!;
    const facet = facetsForQuery('part', category).find(f => f.key === field)!;
    assert.equal(facet.unit, hardwareFields(category)[field]!.unit);
    assert.equal(listing.provenance?.[field]?.source, 'structured');
    const query = (v: number | boolean | string | null) => validateQuery({ mode: 'part', category, includeProviders: ['ebay-us'],
      attributeFilters: { [field]: v } });
    assert.ok(passesQuery(listing, query(value)));

    assert.ok(!passesQuery(listing, query(null)));
  }
});
