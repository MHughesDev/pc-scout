import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DRAFT, toSearchQuery } from '../src/lib/query.js';
import { availableSources, copyFilters, readPage, removeSchedule, writeSchedule, type SavedSearch, type Source } from '../src/lib/saved.js';

const saved: SavedSearch = {
  id: 'one', revision: 3, name: 'Kit', intervalMinutes: 60, enabled: false,
  query: { mode: 'part', category: 'memory', moduleCount: 2, memoryTypes: ['DDR5'], includeProviders: ['a'] },
  status: 'paused', nextRunMs: null, lastRunMs: null,
};

test('filter copies preserve memory details and never silently widen unsupported API constraints', () => {
  const filters = copyFilters(saved.query)!;
  assert.equal(filters.mode, 'part');
  assert.equal(filters.moduleCount, 2);
  assert.equal(toSearchQuery(filters).includeProviders, undefined);
  assert.deepEqual(filters.memoryTypes, ['DDR5']);
  assert.equal(copyFilters({ ...saved.query, excludeSellers: ['avoid'] }), undefined);
});

test('only eligible free live adapters can be selected for a schedule', () => {
  const source: Source = {
    id: 'ok', name: 'Test', cost: 'free_open', enabled: true, hasLiveFetch: true,
    kinds: ['part'], categories: ['memory'], readiness: 'ready',
  };
  const allowed = availableSources([
    source, { ...source, cost: 'paid' }, { ...source, enabled: false },
    { ...source, hasLiveFetch: false }, { ...source, kinds: ['pc'] }, { ...source, categories: ['gpu'] },
  ], { ...DEFAULT_DRAFT, mode: 'part', category: 'memory' });
  assert.deepEqual(allowed, [source]);
});

test('saved search reads, edits and deletes use local endpoints and revision checks', async t => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({});
  });
  await readPage(20, new AbortController().signal);
  await writeSchedule(saved);
  await writeSchedule({ ...saved, enabled: true }, saved);
  await removeSchedule(saved);
  assert.deepEqual(calls.map(c => [c.init.method ?? 'GET', c.url]), [
    ['GET', '/api/saved-searches?limit=20&offset=20'],
    ['POST', '/api/saved-searches'],
    ['PUT', '/api/saved-searches/one'],
    ['DELETE', '/api/saved-searches/one?revision=3'],
  ]);
  for (const call of calls) assert.equal(new Headers(call.init.headers).get('x-pc-scout'), 'local');
  const create = JSON.parse(String(calls[1]!.init.body));
  assert.deepEqual(create, { name: 'Kit', intervalMinutes: 60, enabled: false, query: saved.query });
  assert.deepEqual(JSON.parse(String(calls[2]!.init.body)), { ...create, enabled: true, revision: 3 });
});

test('save filters honor region, listing format and free access without requiring credentials on hand', () => {
  const us: Source = {
    id: 'auction', name: 'Auctions', cost: 'free_key', enabled: true, hasLiveFetch: true,
    kinds: ['pc'], regions: ['US'], listingTypes: ['auction'], readiness: 'needs_credentials',
  };
  const draft = { ...DEFAULT_DRAFT, mode: 'pc' as const, pickupCountry: 'US', postalCode: '64843', radiusKm: 75 };
  assert.deepEqual(availableSources([us, { ...us, freeCredentials: false }], draft), [us]);
  assert.deepEqual(availableSources([us], { ...draft, pickupCountry: 'CA' }), []);
  assert.deepEqual(availableSources([us], { ...draft, listingTypes: ['fixed'] }), []);
});

test('date-only lot sources can be selected only when the form allows their offers', () => {
  const lots: Source = {
    id: 'lots', name: 'Lots', cost: 'free_key', enabled: true, hasLiveFetch: true, kinds: ['pc'],
    listingTypes: ['auction'], unsupportedFilters: ['excludeLots', 'endingWithinHours'], readiness: 'needs_credentials',
  };
  assert.deepEqual(availableSources([lots], DEFAULT_DRAFT), []);
  const include = { ...DEFAULT_DRAFT, excludeLots: false };
  assert.deepEqual(availableSources([lots], include), [lots]);
  assert.deepEqual(availableSources([lots], { ...include, listingTypes: ['auction'], endingWithinHours: 6 }), []);
});

test('a source requiring targeted keywords cannot be scheduled for an empty or unsafe term', () => {
  const source: Source = {
    id: 'bidprowl', name: 'BidProwl', cost: 'free_open', enabled: true, hasLiveFetch: true, kinds: ['pc'],
    listingTypes: ['auction'], requiresKeyword: true, unsupportedFilters: ['excludeLots'], readiness: 'ready',
  };
  const draft = { ...DEFAULT_DRAFT, excludeLots: false };
  assert.deepEqual(availableSources([source], draft), []);
  assert.deepEqual(availableSources([source], { ...draft, q: 'https://example.invalid' }), []);
  assert.deepEqual(availableSources([source], { ...draft, q: 'PowerEdge' }), [source]);
});
