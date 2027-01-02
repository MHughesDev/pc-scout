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

import { hasActivationMaterial } from '@pc-scout/core';
import { observation } from '../src/inventory/observation.js';
import { Ledger } from '../src/inventory/ledger.js';
import { run, sources } from './valuation-fixture.js';

test('activation material never reaches search or direct ledger writes', () => {
  const marker = Array(5).fill('TEST0').join('-');
  for (const patch of [{ title: marker }, { description: 'Product key: TEST012345' },
    { structured: { 'License Key': 'opaque' } }, { identifiers: { mpn: marker } },
    { url: 'https://shop.merchant.org/' + marker.replaceAll('-', '%2D') }]) {
    assert.equal(hasActivationMaterial(patch), true);
    assert.equal(listing(patch), null);
  }
  const row = listing({ title: 'Windows 11 Pro key only' })!;
  assert.equal(row.category, 'os_software');
  assert.equal(observation({ ...row, identifiers: { sku: marker } }), undefined);
  assert.equal(listing({ title: 'Keyboard with five macro keys' })!.category, 'keyboard');
});

test('explicit entitlements, miscellaneous, bundles and unknowns retain original offers only in review', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    ledger.record(run('key', { category: 'os_software', title: 'Windows 11 Pro key only' }));
    ledger.record(run('extra', { category: 'other', title: 'Screws' }));
    ledger.record(run('mixed', { category: 'gpu', title: 'GPU with Windows 11 license' }));
    ledger.record(run('unknown', { category: undefined, title: 'Unclassified item' }));
    assert.deepEqual(ledger.catalog.review().map(item => item.reason),
      ['unverified_entitlement','miscellaneous_review','bundled_entitlement','unknown_category']);
    assert.equal(ledger.catalog.products().length, 0);
    assert.equal(ledger.summary().observations, 4);
  } finally { ledger.close(); }
});

import { summarizeEntitlements } from '@pc-scout/core';
test('bounded aggregate accounting excludes redacted input from entitlement totals', () => {
  const counts = summarizeEntitlements([
    { title: 'Windows 11 Pro 12 months 1 seat digital download', category: 'os_software' },
    { title: 'Private', structured: { activationKey: 'do-not-copy' } },
    { title: 'Bracket for GeForce RTX 5090' }, { title: 'Screws', category: 'other' }, { title: 'Unknown' },
  ]);
  assert.deepEqual(counts, { redacted: 1, entitlement: 1, complete: 1, accessory: 1,
    miscellaneous: 1, unclassified: 1, bundle: 0, hardware: 0 });
  assert.throws(() => summarizeEntitlements(Array(2001).fill({ title: 'test' })));
});
