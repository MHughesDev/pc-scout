import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePciIds, lookupPciId } from '../src/hardware/pci.js';

const origin = { source: 'urn:example:synthetic', license: 'Test fixture', retrievedAt: '2026-07-04T13:00:00Z' };
const header = '#\tVersion: 2026.07.03\n';
const data = header + [
  'AB01  Example Vendor', '\t0001  Example Controller',
  '# Comment inside a device block', '\t\t1234 00FA  Example Assembly',
  '\t0002  Second Controller', '\t\t1234 00FA  Second Assembly',
  '1234  Assembly Vendor', '\t0001  Other Controller',
  'S 1234', '\t00FA  Device-independent assembly',
  'C 03  Class', '\t00  Subclass', '\t\t00  Interface',
  'Z extension', '\t0001  Unrelated row', '\t\t1234 00fa  Must not overwrite',
].join('\n');

test('PCI names retain the file edition and line, with distinct vendor, device and subsystem identities', () => {
  const index = parsePciIds(data.replaceAll('\n', '\r\n'), origin);
  assert.deepEqual(index.provenance, { ...origin, version: '2026.07.03' });
  assert.equal(index.records.size, 8);
  assert.equal(index.conflicts, 0);
  for (const [key, kind, name, line] of [
    ['AB01', 'vendor', 'Example Vendor', 2],
    ['AB01:0001', 'device', 'Example Controller', 3],
    ['AB01:0001:1234:00fa', 'subsystem', 'Example Assembly', 5],
    ['ab01:0002:1234:00fa', 'subsystem', 'Second Assembly', 7],
    ['1234:0001', 'device', 'Other Controller', 9],
    ['S:1234:00FA', 'generic_subsystem', 'Device-independent assembly', 11],
  ] as const) {
    assert.deepEqual(lookupPciId(index, key), {
      status: 'matched', provenance: index.provenance, entry: { id: key.toLowerCase(), kind, name, line },
    });
  }
});

test('no fallbacks, fuzzy matches, suffix truncation, or implicit Windows field reordering', () => {
  const index = parsePciIds(data, origin);
  for (const key of ['ffff', 'ab01:ffff', 'ab01:0001:1234:00fb', '1234:0001:1234:00fa', 'ab01:0001:00fa:1234']) {
    assert.equal(lookupPciId(index, key).status, 'unknown');
  }
  for (const key of ['', ' ab01', '0xab01', 'ab01\n', 'ab01:1', 'ab01:0000:1234', 'ab01:xxxx',
    'ab01:0001:1234:00fa:1234', 'PCI\\VEN_AB01&DEV_0001&SUBSYS_00FA1234']) {
    assert.equal(lookupPciId(index, key).status, 'malformed');
  }
  const unregistered = parsePciIds(header + 'abcd  Test\n\t0000  Part\n\t\t1234 00fa  Assembly', origin);
  assert.equal(lookupPciId(unregistered, 'abcd:0000:1234:00fa').status, 'unknown');
});

test('identical PCI rows replay once and conflicting parent names veto dependent matches', () => {
  const replay = parsePciIds(data + '\nab01  Example Vendor\n\t0001  Example Controller', origin);
  assert.equal(replay.conflicts, 0);
  assert.equal(replay.records.size, 8);
  const index = parsePciIds(data + '\nab01  Example Vendor\n\t0001  Other name\n\t0001  Example Controller', origin);
  assert.equal(index.conflicts, 1);
  assert.equal(lookupPciId(index, 'ab01:0001').status, 'ambiguous');
  assert.equal(lookupPciId(index, 'ab01:0001:1234:00fa').status, 'ambiguous');
  assert.equal(lookupPciId(index, 'ab01:0002:1234:00fa').status, 'matched');
  const vendor = parsePciIds(data + '\n1234  Conflicting vendor', origin);
  assert.equal(lookupPciId(vendor, 'ab01:0002:1234:00fa').status, 'ambiguous');
  assert.equal(lookupPciId(vendor, 's:1234:00fa').status, 'ambiguous');
});

test('bad or excessive PCI input fails before exposing a partial index', () => {
  for (const bad of ['abcd  Vendor', header, header + header + 'abcd  Vendor',
    '# Version: 2026.02.30\nabcd  Vendor', header + 'abcg  Vendor',
    header + '\t0001  Orphan', header + 'abcd  Vendor\n\t\t1234 0001  Orphan',
    header + 'abcd  Vendor\n\t00x0  Bad', header + 'S abcd\n\t0001  Orphan',
    header + 'abcd  Vendor\n\t0001  Part\n\t\t1234 000  Invalid length']) {
    assert.throws(() => parsePciIds(bad, origin));
  }
  assert.throws(() => parsePciIds(data, { ...origin, license: '' }), /provenance/);
  assert.throws(() => parsePciIds(data, { ...origin, retrievedAt: '2026-07-04' }), /provenance/);
  assert.throws(() => parsePciIds(data + '\n#' + 'x'.repeat(1024), origin), RangeError);
  assert.throws(() => parsePciIds(data + '\n'.repeat(150_001), origin), RangeError);
  assert.throws(() => parsePciIds(' '.repeat(8 * 1024 * 1024 + 1), origin), RangeError);
});
