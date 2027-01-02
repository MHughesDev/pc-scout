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

import { inspectOfferLinks } from '@pc-scout/core';

test('repeat observations, exact mirrors, independent sellers and possible reposts remain distinct', () => {
  const a = listing('a'), b = listing('b'), c = listing('c', { url: 'https://shop.merchant.org/item/2' });
  const d = listing('d', { seller: { name: 'Independent' } });
  const before = structuredClone(a);
  const page = [a, a, b, c, d];
  const report = inspectOfferLinks(page);
  assert.deepEqual(report, inspectOfferLinks([...page].reverse()));
  assert.equal(report.duplicateObservations, 1);
  assert.equal(report.uniqueOffers, 4);
  assert.deepEqual(report.mirrors, [{ reason: 'matching_seller_url_terms', ids: ['a:1', 'b:1'] }]);
  assert.equal(report.possibleReposts.length, 1);
  assert.equal(report.productLinks.length, 1);
  assert.deepEqual(a, before);
  assert.doesNotMatch(JSON.stringify(report), /merchant.org|Independent/);
  const changed = inspectOfferLinks([a, b, { ...a, price: { amount: 50, currency: 'USD' } }]);
  assert.deepEqual(changed.heldRevisions, ['a:1']);
  assert.equal(changed.mirrors.length, 0);
  assert.throws(() => inspectOfferLinks(Array(10001).fill(a)));
});

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

test('approved page pins observation, product and decision and rolls back on a concurrent correction', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-'));
  const file = join(dir, 'test.db'), ledger = new Ledger(file, sources), db = new DatabaseSync(file);
  t.after(() => { db.close(); ledger.close(); rmSync(dir, { recursive: true }); });
  for (const id of ['a', 'b', 'c']) ledger.record(run(id, { price: 90 + id.charCodeAt(0) }));
  // Earlier rules linked a copied barcode regardless of the accessory-only text.
  db.exec("UPDATE observations SET snapshot=json_set(snapshot,'$.title','DDR5 box only') WHERE id>1");
  const before = db.prepare('SELECT id, offer_id, amount, snapshot FROM observations ORDER BY id').all();
  const page = { after: 1, limit: 2 }, preview = ledger.catalog.recheck(page);
  assert.equal(preview.flagged.length, 2);
  ledger.catalog.correct(3, preview.flagged[1]!.decisionId, 1);
  assert.throws(() => ledger.catalog.recheck(page, true, preview.flagged), /Stale/);
  assert.equal(ledger.catalog.members(1).length, 3);
  const current = ledger.catalog.recheck(page);
  assert.equal(current.flagged.length, 1);
  assert.throws(() => ledger.catalog.recheck(page, true, [{ ...current.flagged[0]!, observationId: 73 }]), /Stale/);
  assert.equal(ledger.catalog.recheck(page, true, current.flagged).flagged[0]!.reason, 'accessory_or_exclusion');
  assert.equal(ledger.catalog.recheck(page).flagged.length, 0);
  assert.equal(ledger.catalog.decisions(3).at(-1)!.reason, 'operator_linked');
  assert.deepEqual(db.prepare('SELECT id, offer_id, amount, snapshot FROM observations ORDER BY id').all(), before);
});
