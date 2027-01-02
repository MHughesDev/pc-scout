import assert from 'node:assert/strict';
import test from 'node:test';
import { dedupeListings, relatedOffers, variantEvidence } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run, sources } from './valuation-fixture.js';
import { loadWeeks } from '../src/market/refresh.mjs';
import { referenceIndex } from '../src/inventory/reference.js';
import { observation } from '../src/inventory/observation.js';

const listing = (id: string, patch: Parameters<typeof run>[1] = {}) => {
  const l = run(id, { seller: { name: 'Shop', url: 'https://shop.merchant.org/user/s1' },
    url: 'https://shop.merchant.org/item/1', ...patch }).batches.get('shop')![0]!;
  l.provider.id = id;
  l.id = id + ':1';
  return l;
};

test('copied keys on accessory titles cannot form groups, products or priced references', () => {
  const patch = { title: 'DDR5 2x16GB UDIMM empty box', identifiers: { upc: '649528943019' } };
  const items = [listing('a', patch), listing('b', patch)];
  assert.equal(variantEvidence(items[0]!).veto, 'accessory_or_exclusion');
  assert.equal(dedupeListings(items).groups.length, 0);
  assert.equal(relatedOffers(items).size, 0);
  const ledger = new Ledger(':memory:', sources);
  try {
    ledger.record(run('box', patch));
    assert.equal(ledger.catalog.review()[0]!.reason, 'accessory_or_exclusion');
    assert.deepEqual(referenceIndex(loadWeeks(null).weeks).match(observation(items[0]!)!.snapshot, at),
      { status: 'review', reason: 'identity_evidence' });
  } finally { ledger.close(); }
});

test('missing middle variants never bridge distinct chip widths, finishes or card lengths', () => {
  for (const [category, field, left, right] of [
    ['memory', 'memory.deviceWidth', 4, 8], ['gpu', 'gpu.lengthMm', 280, 345],
    ['storage', 'storage.tbw', 1200, 600], ['memory', 'memory.rgb', false, true],
  ] as const) {
    for (const values of [[left, undefined, right], [undefined, right, left]]) {
      const ledger = new Ledger(':memory:', sources);
      try {
        values.forEach((value, i) => ledger.record(run(String(i), { category, title: 'Component 503',
          structured: { [field]: value } })));
        assert.equal(ledger.catalog.members(1).length, 1, field);
        assert.equal(ledger.catalog.review().length, 2);
        assert.equal(ledger.summary().observations, 3);
      } finally { ledger.close(); }
    }
  }
  assert.notEqual(variantEvidence(listing('a', { title: 'GPU white' })).signature,
    variantEvidence(listing('b', { title: 'GPU black' })).signature);
});
