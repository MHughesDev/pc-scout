import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPartSpecs, normalizeListing, passesQuery, type RawListing } from '@pc-scout/core';

const listing = (patch: Partial<RawListing>) => normalizeListing({
  externalId: 'part-1', url: 'https://shop.merchant.org/item/1', title: 'Item', price: 45,
  ...patch,
}, { kind: 'part', provider: { id: 'shop', name: 'Test', region: 'US', tier: 'T4' } });

test('software separates reported seats, term and delivery medium from device count and stock', () => {
  const row = listing({ category: 'os_software', title: 'Windows 11 Pro subscription 2 years 5 seats 3 devices digital download', quantity: 8 })!;
  assert.ok(passesQuery(row, { mode: 'part', category: 'os_software', attributeFilters: {
    'os_software.edition': 'Pro', 'os_software.medium': 'Download', 'os_software.devices': 3,
    'os_software.seats': 5, 'os_software.termMonths': 24, 'os_software.platform': 'Windows',
  } }));
  const partial = extractPartSpecs({ category: 'os_software', title: 'Windows or macOS 1 year or 2 years 1 seat' }).specs.attributes!;
  assert.equal(partial['os_software.termMonths'], undefined);
  assert.equal(partial['os_software.devices'], undefined);
  assert.equal(partial['os_software.platform'], undefined);
  assert.equal(partial['os_software.seats'], 1);
});

import { reviewItem } from '@pc-scout/core';
test('parent model is scoped to the accessory and unknown labels never become the searched hardware', () => {
  const title = 'Support bracket for GeForce RTX 5090, includes 2 brackets';
  const { specs, provenance } = extractPartSpecs({ title, category: 'gpu' });
  assert.equal(specs.category, 'other');
  assert.equal(provenance.category?.source, 'title');
  assert.equal(specs.gpu, undefined);
  assert.deepEqual(reviewItem(specs, title), { kind: 'accessory', parent: 'GeForce RTX 5090',
    included: 2, reason: 'accessory_parent' });
  const unknown = extractPartSpecs({ title: 'GPU mystery', structured: { category: 'future class' } }).specs;
  assert.equal(unknown.category, undefined);
  assert.equal(reviewItem(unknown, 'GPU mystery').kind, 'unclassified');
  assert.equal(reviewItem({ kind: 'part', category: 'other' }, 'Loose screws').kind, 'miscellaneous');
  assert.equal(reviewItem({ kind: 'part', category: 'gpu' }, 'GPU with Windows 11 license').kind, 'bundle');
});
