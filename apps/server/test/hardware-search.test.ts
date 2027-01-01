import { localServer } from '../src/access.js';
import { registerSearch } from '../src/search-routes.js';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry } from '@pc-scout/providers';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assessCompatibility, HARDWARE_PARSER_VERSION, normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateQuery } from '../src/saved/validation.js';
import { DEFAULT_DRAFT, toSearchQuery } from '../../web/src/lib/query.js';
import { copyFilters } from '../../web/src/lib/saved.js';

test('a saved parts search preserves exact false, range and unknown predicates', () => {
  const attributeFilters = { 'memory.ecc': false, 'memory.voltageV': { max: 1.35 }, 'memory.rank': null };
  const draft = { ...DEFAULT_DRAFT, mode: 'part' as const, category: 'memory' as const, attributeFilters };
  const fields = JSON.parse(JSON.stringify(toSearchQuery(draft)));
  const query = validateQuery({ ...fields, includeProviders: ['ebay-us'] });
  assert.deepEqual(copyFilters(query)?.attributeFilters, attributeFilters);
  const pc = toSearchQuery({ ...draft, mode: 'pc' });
  assert.ok(!('attributeFilters' in pc));
  for (const bad of [{ 'cpu.socket': 'AM5' }, { 'product.mpn': 'token=secret' }, { 'memory.modules': -1 }]) {
    assert.throws(() => validateQuery({ ...query, attributeFilters: bad }), TypeError);
  }
});

test('hardware observations survive restart and attestation conflicts invalidate a fit', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pc-scout-hardware-'));
  const path = join(directory, 'inventory.sqlite');
  let open: Ledger | undefined;
  t.after(() => { open?.close(); rmSync(directory, { recursive: true, force: true }); });
  const provider = { id: 'mock', name: 'Mock', tier: 'T1' };
  const listing = normalizeListing({
    title: '120mm case fan', externalId: 'test', price: 15, category: 'case_fan',
    url: 'https://store.merchant.org/products/case-fan', identifiers: { upc: '036000291452' },
    description: '4-pin. Private note', structured: { 'fan.thicknessMm': 25, private: 'Private note' },
  }, { kind: 'part', provider })!;
  const now = Date.parse(listing.fetchedAt);
  const sources = new Set(['mock']);
  const ledger = new Ledger(path, sources);
  try {
    ledger.record({ id: 'test-run', startedMs: now, finishedMs: now + 5, mode: 'live', kind: 'part',
      outcome: 'completed', providers: [{ providerId: 'mock', name: 'Mock', tier: 'T1', cost: 'free_open',
        state: 'done', fetched: 1, kept: 1, pages: 1, elapsedMs: 5 }], batches: new Map([['mock', [listing]]]) });
  } finally { ledger.close(); }

  const db = new Ledger(path, sources);
  open = db;
  const snapshot = db.history(1).items[0]!.data;
  assert.equal(snapshot.specs.kind, 'part');
  assert.equal(snapshot.specs.attributeVersion, HARDWARE_PARSER_VERSION);
  assert.equal(snapshot.specs.attributes?.['fan.sizeMm'], 120);
  assert.equal(snapshot.provenance?.['fan.sizeMm']?.source, 'title');
  assert.equal(snapshot.provenance?.['fan.connector']?.source, 'description');
  assert.equal(snapshot.provenance?.['fan.thicknessMm']?.source, 'structured');
  assert.doesNotMatch(JSON.stringify(snapshot), /Private note/);

  const catalog = db.catalog.specs;
  const product = db.catalog.products()[0]!.productId;
  assert.deepEqual(catalog.fields(product), []);
  const origin = { verifiedMs: now, confidence: 1, license: 'test fixture', source: 'https://vendor.example/fan' };
  for (const [field, value] of Object.entries({
    'fan.sizeMm': 120, 'fan.thicknessMm': 25, 'fan.connector': '4-pin',
  })) catalog.attest(product, { field, value, ...origin });
  const host = Object.entries({ 'case.fanSizeMm': 120, 'case.maxFanThicknessMm': 25,
    'available.fanConnector': '4-pin', 'available.fanHeaders': 1 })
    .map(([field, value]) => ({ ...origin, field, value, source: 'user' }));
  const evaluate = () => assessCompatibility('case_fan', [...catalog.fields(product), ...host]);
  assert.equal(evaluate().status, 'compatible');
  catalog.attest(product, { ...origin, field: 'fan.sizeMm', value: 140, source: 'https://other.example/fan' });
  assert.equal(evaluate().status, 'unknown');
  assert.equal(evaluate().checks.find(c => c.id === 'fan-size')?.evidence.length, 3);
});

test('HTTP validates nested hardware predicates before dispatch', async t => {
  const app = localServer({});
  const ledger = new Ledger(':memory:', new Set());
  app.addHook('onClose', async () => ledger.close());
  t.after(() => app.close());
  const seen: unknown[] = [];
  registerSearch(app, ledger, 'fixtures', () => assert.fail('fixture write'), opts => {
    if (opts.query.mode === 'part') seen.push(opts.query.attributeFilters);
    return runSearch({ ...opts, registry: new ProviderRegistry([]) });
  });
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/search', payload,
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' } });
  const attributeFilters = { 'memory.voltageV': { max: 1.35 }, 'memory.ecc': false, 'memory.rank': null };
  assert.equal((await post({ mode: 'part', category: 'memory', attributeFilters })).statusCode, 202);
  for (const invalid of [{ mode: 'pc' }, { mode: 'part' }, { mode: 'part', category: 'gpu' }]) {
    assert.equal((await post({ ...invalid, attributeFilters })).statusCode, 400);
  }
  assert.deepEqual(seen, [attributeFilters]);
});
