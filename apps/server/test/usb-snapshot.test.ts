import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupPciId, lookupUsbId } from '@pc-scout/core';
import { loadPci } from '../src/components/pci-snapshot.js';
import { loadUsb, prepareUsb, usbPart, usbRelease } from '../src/components/usb-snapshot.js';

test('USB and PCI keep all 636 numeric collisions isolated across both catalogs', () => {
  const usb = loadUsb(), pci = loadPci();
  const keys = [...usb.records.keys()];
  const overlapping = keys.filter(key => pci.records.has(key));
  assert.equal(usb.version, '2026.12.25');
  assert.deepEqual([usb.records.size, usb.duplicates, usb.conflicts], [24017, 0, 0]);
  assert.equal(keys.filter(key => key.length === 4).length, 3430);
  assert.equal(keys.filter(key => lookupUsbId(usb, key).status === 'matched').length, 24017);
  assert.equal(overlapping.length, 636);
  assert.equal(overlapping.filter(key => key.length === 9).length, 32);
  assert.equal(usb.records.get('10de')?.name, 'Authenex, Inc.');
  assert.equal(pci.records.get('10de')?.name, 'NVIDIA Corporation');
  assert.equal(lookupUsbId(usb, '10de:2684').status, 'unknown');
  assert.equal(lookupPciId(pci, '10de:2684').status, 'matched');
});

test('USB publication rejects unreviewed revisions, missing and reordered partitions', () => {
  const parts = Array.from({ length: usbRelease.parts }, (_, i) => usbPart(i));
  assert.throws(() => prepareUsb(Buffer.concat(parts)), /Unreviewed/);
  assert.throws(() => loadUsb(parts.slice(1)), /partitions/);
  assert.throws(() => loadUsb([...parts].reverse()), /checksum/);
});
