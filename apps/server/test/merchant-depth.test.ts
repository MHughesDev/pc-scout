import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RawListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { at, quote, run } from './valuation-fixture.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { merchantDepth, resolveSellers } from '../src/inventory/merchant-depth.js';

test('only recorded scopes identify a seller and cross-feed collapse requires explicit reviewed aliases', () => {
  const scoped = resolveSellers();
  assert.equal(scoped('one', null, 'same:1'), null);
  assert.equal(scoped('one', 1, 'bad%:1'), null);
  assert.equal(scoped('one', 1, 'no-seller'), null);
  assert.equal(scoped('one', 1, 'same:1')!.key, scoped('one', 1, 'same:2')!.key);
  assert.notEqual(scoped('one', 1, 'same:1')!.key, scoped('two', 1, 'same:1')!.key);
  assert.equal(scoped('direct', 0, 'item1')!.key, scoped('direct', 0, 'item2')!.key);
  const group = [{ provider: 'one', merchant: 'a:b' }, { provider: 'direct', merchant: null }];
  const linked = resolveSellers([group]);
  assert.equal(linked('one', 1, 'a%3Ab:1')!.key, linked('direct', 0, 'item')!.key);
  assert.notEqual(linked('one', 1, 'a%3Ab:1')!.key, linked('two', 1, 'a%3Ab:1')!.key);
  assert.throws(() => resolveSellers([group, group]), /overlapping/);
});

const providers = new Set(['newegg', 'walmart', 'bestbuy', 'shop', 'microcenter']);
const now = at + 1000;
function entry(provider: string, id: string, patch: Partial<RawListing> = {}, region = 'US') {
  const data = run(provider + '-' + id, { externalId: id, ...patch }, at, region);
  const listings = data.batches.get('shop')!;
  listings[0]!.provider.id = provider;
  listings[0]!.seller.type = ['newegg', 'walmart'].includes(provider) ? 'marketplace' : 'retailer';
  data.batches = new Map([[provider, listings]]);
  data.providers[0]!.providerId = provider;
  return data;
}

test('linked asks separate unknown merchants, currencies, condition, region and expired checks', async t => {
  const ledger = new Ledger(':memory:', providers, new Map());
  t.after(() => ledger.close());
  const read = async () => (await ledger.measure(now)).merchants;
  assert.equal((await read()).products, 0);
  ledger.record(entry('shop', 'unknown'));
  assert.equal((await read()).groups.zero.total, 1);
  ledger.record(entry('newegg', 'privateKey:1'));
  ledger.record(entry('newegg', 'privateKey:2'));
  ledger.record(entry('walmart', 'other:3', { condition: 'used' }));
  ledger.record(entry('walmart', 'other:4', { currency: 'CAD' }));
  ledger.record(entry('walmart', 'other:5', {}, 'CA'));
  const a = await read();
  assert.equal(a.groups.one.total, 1);
  assert.equal(a.groups.one.examples[0]!.sellers, 1);
  assert.deepEqual([a.asks, a.unknown, a.direct, a.marketplace], [6, 1, 0, 5]);
  assert.equal(a.independentCompetition, 0);
  ledger.record(entry('newegg', 'secondMerchant:6'));
  const b = await read();
  assert.equal(b.groups.multiple.total, 1);
  assert.equal(b.independentCompetition, 1);
  assert.equal(b.groups.multiple.examples[0]!.sellers, 2);
  assert.equal(b.incompleteDelivery, 7);
  assert.doesNotMatch(JSON.stringify(b), /privateKey|other|secondMerchant|merchant.org/);
  const expired = (await ledger.measure(at + 900_000)).merchants;
  assert.deepEqual([expired.priced, expired.unpriced, expired.groups.zero.total], [0, 1, 1]);
});

test('verified matching asks compete on delivery only with exact single-pack quotes to the same destination', async t => {
  const db = new Ledger(':memory:', providers, new Map());
  t.after(() => db.close());
  db.record(entry('bestbuy', 'a'));
  db.record(entry('microcenter', 'b'));
  db.record(entry('microcenter', 'c'));
  const read = async () => (await db.measure(now)).merchants;
  db.valuations.record({ quotes: [quote(1), quote(2, { shipping: null }), quote(3, { destination: 'US-NY' })] }, now);
  const first = await read();
  assert.equal(first.deliveredCompetition, 0);
  assert.equal(first.incompleteDelivery, 1);
  assert.equal(first.competingProviders, 1);
  assert.equal(first.groups.multiple.examples[0]!.independent, 2);
  db.valuations.record({ quotes: [quote(3)] }, now);
  assert.equal((await read()).deliveredCompetition, 1);
});

test('read-only reopened report collapses only explicit cross-feed aliases', t => {
  const dir = mkdtempSync(join(tmpdir(), 'merchants-'));
  const filename = join(dir, 'test.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = new Ledger(filename, providers, new Map());
  try {
    ledger.record(entry('newegg', 'first:1'));
    ledger.record(entry('walmart', 'second:2'));
  } finally { ledger.close(); }
  const reader = new DatabaseSync(filename, { readOnly: true });
  try {
    const a = merchantDepth(reader, new Map(), now);
    assert.equal(a.groups.multiple.total, 1);
    assert.equal(a.independentCompetition, 0);
    const b = merchantDepth(reader, new Map(), now, [[{ provider: 'newegg', merchant: 'first' },
      { provider: 'walmart', merchant: 'second' }]]);
    assert.equal(b.groups.one.total, 1);
    assert.equal(b.competingProviders, 1);
  } finally { reader.close(); }
});

test('an operator link cannot erase a variant or pack conflict for market comparisons', async t => {
  const ledger = new Ledger(':memory:', providers, new Map());
  t.after(() => ledger.close());
  ledger.record(entry('bestbuy', 'kit'));
  ledger.record(entry('microcenter', 'single', { title: 'DDR5 1x32GB UDIMM Rev 1.0' }));
  const review = ledger.catalog.decisions(2)[0]!;
  assert.equal(review.productId, null);
  ledger.catalog.correct(2, review.decisionId, 1);
  const report = (await ledger.measure(now)).merchants;
  assert.deepEqual([report.asks, report.withheld, report.groups.one.total, report.competingProviders], [2, 1, 1, 0]);
});
