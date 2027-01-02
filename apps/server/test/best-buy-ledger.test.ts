import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry, retailProvider } from '@pc-scout/providers';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger } from '../src/inventory/ledger.js';

test('intercepted PC and part pages keep separate Best Buy SKUs with no duplicate observations on reopen', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'best-buy-ledger-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const open = () => new Ledger(join(folder, 'inventory.sqlite'), new Set(['bestbuy']));
  for (const [name, value] of Object.entries({ PC_SCOUT_MODE: 'live', BESTBUY_API_KEY: 'mock' })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  const registry = new ProviderRegistry([retailProvider('bestbuy', JSON.stringify({ bestbuy: {
    route: 'api', permission: 'collection-comparison-and-history', region: 'US', currency: 'USD',
    until: new Date(Date.now() + 90_000).toISOString(),
  } }))]);
  const wire = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const target = new URL(url);
    const page = Number(target.searchParams.get('page'));
    const pc = target.pathname.includes('Laptop');
    const product = (sku: number) => ({ sku, name: pc ? 'Laptop 16GB 1TB PC' : 'DDR5 32GB RAM',
      url: 'https://www.bestbuy.com/site/test/' + sku + '.p', salePrice: sku, onlineAvailability: sku !== 102,
      inStoreAvailability: true, upc: pc ? '036000291452' : null, shippingCost: pc ? 4 : null });
    return Response.json({ currentPage: page, totalPages: pc ? 1 : 2,
      products: pc ? [product(501)] : page === 1 ? [product(101)] : [product(101), product(102)] });
  });
  const db = open();
  try {
    for (const query of [{ mode: 'pc', q: 'Laptop' }, { mode: 'part', category: 'memory', q: 'DDR5' }] as const) {
      const record = collectRun(db, { id: query.mode, startedMs: Date.now(), kind: query.mode, mode: 'live' },
        () => assert.fail('ledger failed'));
      await runSearch({ registry, onEvent: record, query });
    }
  } finally { db.close(); }
  const reopened = open();
  try {
    const rows = reopened.inventory({ provider: 'bestbuy' }).items;
    assert.equal(wire.mock.callCount(), 3);
    assert.deepEqual(rows.map(r => r.data.identifiers?.sku).sort(), ['101', '102', '501']);
    assert.equal(reopened.summary().observations, 3);
    assert.equal(rows.filter(r => r.data.identifiers?.upc).length, 1);
    assert.equal(rows.filter(r => r.data.delivered).length, 1);
    assert.equal(rows.filter(r => r.lifecycle?.state === 'verified_active').length, 2);
    assert.equal(rows.find(r => r.externalId === '102')?.lifecycle?.state, 'unknown');
    for (const row of rows) assert.equal(reopened.history(Number(row.offerId)).items.length, 1);
  } finally { reopened.close(); }
});
