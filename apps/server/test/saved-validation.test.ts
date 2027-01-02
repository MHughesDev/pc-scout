import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_QUERY } from '@pc-scout/core';
import { validateQuery } from '../src/saved/validation.js';

const memory = {
  mode: 'part', category: 'memory', q: 'DDR5 2×16 GB', memoryTypes: ['DDR5'], memoryFormFactors: ['DIMM'],
  memoryTotalMinGB: 32, memoryTotalMaxGB: 32, moduleCount: 2, priceMax: 300, currency: 'USD',
  listingTypes: ['fixed', 'auction'], conditionGroups: [], excludeLots: true, sort: 'price_asc',
  limit: 300, budgetMs: 20_000, includeProviders: ['ebay-us', 'mercadolibre-ar'],
};

test('scheduled filters round-trip without credentials, demo mode or input mutation changing the scope', () => {
  const input = structuredClone(memory);
  const saved = validateQuery(input);
  input.includeProviders.length = 0;
  assert.deepEqual(saved, memory);
  assert.deepEqual(validateQuery(JSON.parse(JSON.stringify(saved))), saved);
  const pc = { ...DEFAULT_QUERY, requireDiscreteGpu: true, requireSSD: true, requireHDD: true,
    faultTypes: ['no_post'], includeProviders: ['ebay-us'], regions: ['US'] };
  assert.deepEqual(validateQuery(pc), pc);
});

test('scheduled scope must be explicit, unique, free and supported', () => {
  for (const includeProviders of [
    undefined, null, 'ebay-us', [], ['ebay-us', 'ebay-us'], ['ebay-us', 'unregistered'],
    ['google-shopping-serpapi'], ['offerup'], [null], Array(21).fill('ebay-us'),
  ]) assert.throws(() => validateQuery({ ...memory, includeProviders }), TypeError);
  for (const conflict of [{ maxProviders: 1 }, { providerTiers: ['T1'] },
    { excludeProviders: ['ebay-us'] }, { regions: ['GB'] }]) {
    assert.throws(() => validateQuery({ ...memory, ...conflict }), TypeError);
  }
});

test('reject malformed, unbounded, conflicting, mode-specific and secret-bearing filters without echoing them', () => {
  for (const input of [null, [], 'text', {}, { includeProviders: ['ebay-us'] }]) {
    assert.throws(() => validateQuery(input), TypeError);
  }
  for (const bad of [
    { mode: 'other' }, { category: 'invalid' }, { mode: 'pc' }, { systemTypes: ['desktop_tower'] },
    { currency: 'ZZZ' }, { memoryTypes: ['DDR99'] }, { moduleCount: 2.5 }, { moduleCount: 0 },
    { memoryTotalMaxGB: 31 }, { priceMin: 301 }, { priceMax: Infinity }, { priceMin: -1 },
    { conditionGroups: ['constructor'] }, { listingTypes: ['offer'] }, { includeShippingInPrice: 'yes' },
    { q: ' '.repeat(2) }, { q: 'x'.repeat(301) }, { q: 'secret\ntext' }, { q: 'https://merchant.org/path' },
    { q: 'ddr5 access_token=private' }, { excludeTerms: ['Bearer private'] }, { brands: [123] },
    { budgetMs: 60_001 }, { perProviderLimit: 501 }, { limit: 2001 }, { discountMinPct: 101 },
    { headers: { Authorization: 'private' } }, { toString: 'private' }, JSON.parse('{"__proto__":{}}'),
  ]) {
    assert.throws(() => validateQuery({ ...memory, ...bad }),
      { name: 'TypeError', message: 'Invalid saved search query' });
  }
});

test('a GSA schedule requires auction-compatible filters even when a key is absent', () => {
  const gsa = { mode: 'pc', includeProviders: ['gsa-auctions'], listingTypes: ['auction'] };
  assert.deepEqual(validateQuery(gsa), gsa);
  assert.throws(() => validateQuery({ ...gsa, listingTypes: ['fixed'] }));
});

test('whole-lot auctions and date-only deadlines cannot satisfy narrower evidence requirements', () => {
  const scope = { mode: 'pc', includeProviders: ['gsa-auctions'], excludeLots: false };
  assert.deepEqual(validateQuery(scope), scope);
  for (const constraint of [
    { excludeLots: true }, { endingWithinHours: 24 }, { listedWithinHours: 24 }, { hasImages: true }, { radiusKm: 20 },
  ]) assert.throws(() => validateQuery({ ...scope, ...constraint }));
  const old = { ...scope, includeProviders: ['gsa-auctions', 'ebay-us'], excludeLots: true };
  assert.deepEqual(validateQuery(old, 'restore'), old);
  assert.throws(() => validateQuery({ ...old, includeProviders: ['facebook-marketplace'] }, 'restore'));
  assert.throws(() => validateQuery({ ...old, radiusKm: -1 }, 'restore'));
});

test('old deal sources can be read but cannot be newly scheduled', () => {
  for (const retired of ['dealnews', 'hotukdeals', 'slickdeals-computers']) {
    const watch = { mode: 'pc', includeProviders: ['ebay-us', retired] };
    assert.deepEqual(validateQuery(watch, 'restore'), watch);
    assert.throws(() => validateQuery(watch));
  }
});

test('a full delivered limit is never replayed as an item-price watch',()=>{
  const unsupported = {...memory,sort:'delivered_price_asc',shipsTo:'US'};
  assert.throws(()=>validateQuery(unsupported), TypeError);
  assert.throws(()=>validateQuery(unsupported,'restore'), TypeError);
});
