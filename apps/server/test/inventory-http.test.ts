import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { runSearch } from '@pc-scout/engine';
import { defineProvider, ProviderRegistry } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { collectRun } from '../src/inventory/collect.js';
import { registerInventory } from '../src/inventory/routes.js';

test('offline adapter → engine → reopen → inventory and timeline via HTTP', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-http-'));
  const path = join(dir, 'test.sqlite');
  const previous = process.env.PC_SCOUT_MODE;
  t.after(() => {
    if (previous === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  // Only the single, local adapter below is registered. No HTTP traffic leaves the test.
  process.env.PC_SCOUT_MODE = 'live';
  const sources = new Set(['offline']);
  const ledger = new Ledger(path, sources);
  let calls = 0;
  const registry = new ProviderRegistry([defineProvider({
    definition: {
      id: 'offline', name: 'Contract test', tier: 'T1', category: 'retailer', cost: 'free_open',
      nativeFacets: [], rateLimit: { rps: 1 }, regions: ['US'], kinds: ['part'],
    },
    fetch: async () => [{
      url: 'https://store.merchant.org/ram', externalId: 'kit', price: ++calls === 1 ? 205 : 189,
      title: '32GB DDR5 (2x16GB) memory kit', category: 'memory', shippingCost: 5,
    }],
  })]);
  try {
    for (const id of ['first', 'second']) {
      const capture = collectRun(ledger, { id, startedMs: Date.now(), kind: 'part', mode: 'live' }, () => assert.fail('write'));
      const result = await runSearch({
        registry, query: { mode: 'part', category: 'memory', priceMax: 200 }, onEvent: capture,
      });
      assert.equal(result.totalKept, id === 'first' ? 0 : 1);
    }
  } finally { ledger.close(); }

  const reopened = new Ledger(path, sources);
  const app = Fastify();
  try {
    registerInventory(app, reopened);
    const get = async (url: string) => {
      const response = await app.inject({ method: 'GET', url });
      assert.equal(response.statusCode, 200, response.body);
      return response.json();
    };
    const page = await get('/api/inventory?category=memory&q=DDR5&provider=offline');
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].data.delivered.amount, 194);
    const history = await get('/api/inventory/' + page.items[0].offerId + '/history');
    assert.deepEqual(history.items.map((point: { data: { price: { amount: number } } }) => point.data.price.amount), [189, 205]);
    assert.equal((await get('/api/collection/summary')).observations, 2);
    assert.equal((await get('/api/collection/runs')).runs.length, 2);
    const quality = await get('/api/collection/quality?days=1');
    assert.equal(quality.days, 1);
    assert.equal(quality.providers[0].provider, 'offline');
    const counts = quality.providers[0].current;
    assert.equal(counts.attempts, 2);
    assert.equal(counts.requests, 0);
    assert.equal(counts.observed, 2);
    assert.equal(counts.postFiltered, 1);
    assert.equal(counts.matched, 1);
    assert.equal(counts.unreconciled, 0);
    assert.equal((await get('/api/inventory?q=unrelated')).items.length, 0);
    for (const bad of ['/api/collection/quality?days=365', '/api/inventory?limit=10000', '/api/inventory?before=bad', '/api/inventory/0/history']) {
      assert.equal((await app.inject({ method: 'GET', url: bad })).statusCode, 400);
    }
    assert.equal(calls, 2);
  } finally {
    await app.close();
    reopened.close();
  }
});
