import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bucketFor, defaultRegistry, startProviderQuality } from '../src/index.js';

function setup(t: TestContext, approval = 'search-and-history', pages = '2') {
  for (const [name, value] of Object.entries({ MELI_ACCESS_TOKEN: 'mock-token', PC_SCOUT_MLA_APPROVAL: approval,
    PC_SCOUT_MODE: 'live', PC_SCOUT_MLA_PAGES: pages })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  t.mock.method(bucketFor('api.mercadolibre.com', 1, 1), 'acquire', async () => {});
  return () => defaultRegistry.get('mercadolibre-ar')!.search({
    signal: new AbortController().signal, query: { mode: 'part', q: 'memoria DDR5' }, limit: 10,
    now: Date.now, log: () => {}, budgetMs: 5000,
  });
}

test('seller inventory access cannot enable an Argentina buyer search', async t => {
  const run = setup(t, 'seller');
  const wire = t.mock.method(globalThis, 'fetch', async () => { throw Error('blocked'); });
  await assert.rejects(run(), { code: 'needs_credentials' });
  assert.equal(wire.mock.callCount(), 0);
});

import { mlaLocalDay } from '../src/catalog/mla.js';

const listing = (n: number, fields = {}) => ({
  id: 'MLA' + n, site_id: 'MLA', title: 'Memoria DDR5 32 GB', condition: 'usado',
  permalink: 'https://articulo.mercadolibre.com.ar/MLA-' + n + '-memoria',
  price: '120.000,50', currency_id: 'ARS', start_time: '2026-01-02T01:00:00Z',
  shipping: { free_shipping: true }, installments: { amount: 10, quantity: 12 }, ...fields,
});

test('Argentina preserves native prices and wording, rejects foreign IDs, installments and ambiguous amounts', async t => {
  const run = setup(t);
  const wire = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const target = new URL(url);
    assert.equal(target.pathname, '/sites/MLA/search');
    const offset = Number(target.searchParams.get('offset'));
    return Response.json({ site_id: 'MLA', paging: { total: 8, offset, limit: 4 }, results: offset === 0
      ? [listing(1, { id: 'MLB1' }), listing(2, { currency_id: 'BRL' }), listing(3, { price: undefined }), listing(4)]
      : [listing(4), listing(5, { price: '123.45', condition: 'nuevo' }), listing(6, { price: '1.222' }),
         listing(7, { id: 'MLA55' })] });
  });
  const quality = startProviderQuality();
  const result = await quality.run(run);
  assert.equal(result.pages, 2);
  assert.equal(result.truncated, false);
  assert.equal(mlaLocalDay('2026-01-02T01:00:00Z'), '2026-01-01');
  assert.equal(mlaLocalDay('2026-01-02T01:00:00'), undefined);
  const q = quality.snapshot(result);
  assert.deepEqual([q.sourceRows, q.duplicates, q.extractionRejected, q.reasons.missing_price], [8, 1, 5, 2]);
  const [a,b] = result.listings;
  assert.equal(a?.title, 'Memoria DDR5 32 GB');
  assert.equal(a?.conditionRaw, 'usado');
  assert.equal(a?.condition, 'used_good');
  assert.deepEqual(a?.price, { amount: 120000.5, currency: 'ARS' });
  assert.equal(a?.totalPrice, undefined);
  assert.equal(b?.condition, 'new');
  assert.equal(b?.price.amount, 123.45);
  const ids = result.listings.map(r => r.id);
  assert.deepEqual(ids, ['mercadolibre-ar:MLA4', 'mercadolibre-ar:MLA5']);
  assert.deepEqual((await run()).listings.map(r => r.id), ids);
  assert.equal(wire.mock.callCount(), 4);
});

test('MLA refuses wider scope, stops at the grant and treats repeated offsets as partial', async t => {
  const run = setup(t, 'search-and-history', '6');
  const wire = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ paging: { offset: 0, limit: 1, total: 3 }, results: [listing(1)] }));
  await assert.rejects(run(), { code: 'needs_credentials' });
  process.env.PC_SCOUT_MLA_PAGES = '1';
  assert.equal((await run()).truncated, true);
  assert.equal(wire.mock.callCount(), 1);
  process.env.PC_SCOUT_MLA_PAGES = '2';
  const result = await run();
  assert.equal(result.truncated, true);
  assert.equal(result.listings.length, 1);
  assert.equal(wire.mock.callCount(), 3);
});
