import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUsbIds, lookupUsbId } from '../src/hardware/usb.js';

const header = '# Version: 2026.12.25\n';

test('USB separates exact vendor and product IDs, ignoring unrelated usage tables', () => {
  const index = parseUsbIds(header + 'abcd Vendor\n\t0001 Unit\nC 00 Other\n\t0002 Class\nffff Label');
  assert.equal(index.namespace, 'USB');
  assert.equal(index.records.size, 2);
  assert.equal(lookupUsbId(index, 'ABCD').status, 'matched');
  assert.deepEqual(lookupUsbId(index, 'ABCD:0001'), {
    status: 'matched', entry: { id: 'abcd:0001', kind: 'device', name: 'Unit', line: 3 },
  });
  assert.equal(lookupUsbId(index, 'abcd:0002').status, 'unknown');
  for (const id of ['abcd:0001:0000:0000', 'abcd:1', 'abcd:gggg', 'USB\\VID_ABCD&PID_0001', '0001 ']) {
    assert.equal(lookupUsbId(index, id).status, 'malformed');
  }
});

test('same-name replays collapse, conflicts quarantine a key and unresolved children within one revision', () => {
  const first = parseUsbIds(header + '0123 Maker\n\t0001 Part\n\t0001 Part\n\t0001 Variant\n\t0001 Part\n\t0002 Second');
  assert.deepEqual([first.records.size, first.duplicates, first.conflicts], [3, 1, 1]);
  assert.equal(lookupUsbId(first, '0123:0001').status, 'ambiguous');
  assert.equal(lookupUsbId(first, '0123:0002').status, 'matched');
  const later = parseUsbIds('# Version: 2027.01.01\n0123 Maker\n\t0001 Part\n0123 Different');
  assert.equal(lookupUsbId(later, '0123:0001').status, 'ambiguous');
  assert.equal(lookupUsbId(later, '0123').status, 'ambiguous');
  assert.equal(lookupUsbId(first, '0123').status, 'matched');
  assert.notEqual(first.version, later.version);
});

test('USB rejects malformed layouts, version drift within a file and unsafe or oversized input', () => {
  for (const text of ['0001 Maker', header + header + '0001 Maker', '# Version: 2027.02.29\n0001 Maker',
    header + '\t1111 Orphan', header + '0123 Maker\n\t\t0101 Interface', header + '1234 Another\u202ename',
    header + '001x Invalid', header + '0001 ' + 'x'.repeat(520), header + '\n'.repeat(60000)]) {
    assert.throws(() => parseUsbIds(text));
  }
});
