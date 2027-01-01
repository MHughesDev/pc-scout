import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tryConvert, type Listing, type SearchEvent } from '@pc-scout/core';
import { defineProvider, ProviderRegistry } from '@pc-scout/providers';
import { runSearch, type ReadFx } from '../src/orchestrator.js';

const registry = new ProviderRegistry([defineProvider({
  definition: { id: 'money', name: 'Money', category: 'retailer', cost: 'free_open', regions: ['US'],
    kinds: ['part'], tier: 'T1', nativeFacets: [], rateLimit: { rps: 1 } },
  async fetch() {
    await new Promise(resolve => setImmediate(resolve));
    return ['CAD', 'USD', 'EUR'].map(currency => ({
      title: 'DDR5 desktop memory', externalId: currency, url: 'https://store.merchant.org/' + currency,
      currency, price: currency === 'CAD' ? 125 : currency === 'USD' ? 110 : 1, shippingCost: 0,
    }));
  },
})]);

async function search(readFx?: ReadFx, currency = 'USD', priceMax?: number) {
  const events: SearchEvent[] = [];
  const stats = await runSearch({ registry, readFx,
    query: { mode: 'part', currency, priceMax, sort: 'price_asc', groupDuplicates: false },
    onEvent: event => events.push(event) });
  const snapshot = events.find(e => e.type === 'results.snapshot')!;
  const rows = snapshot.rows as Listing[];
  return { stats, rows, order: rows.map(r => r.price.currency) };
}

test('concurrent searches pin separate publications and isolate demo rates from live data', async t => {
  const before = process.env.PC_SCOUT_MODE;
  t.after(() => {
    if (before === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = before;
  });
  process.env.PC_SCOUT_MODE = 'live';
  const now = Date.now();
  const quote = (rate: number, asOf = now): ReadFx => () => ({
    asOf, maxAgeMs: 3600_000, rates: { USD: 1, CAD: rate },
  });
  const [first, second, missing] = await Promise.all([search(quote(1.25)), search(quote(1)), search()]);
  assert.deepEqual(first.order, ['CAD', 'USD', 'EUR']);
  assert.deepEqual(second.order, ['USD', 'CAD', 'EUR']);
  assert.deepEqual(missing.order, ['USD', 'CAD', 'EUR']);
  assert.equal(first.rows[0]!.price.amount, 125);
  assert.equal(first.rows[0]!.priceConverted?.amount, 100);
  assert.equal(first.stats.fxAsOf, now);
  assert.equal(missing.stats.fxAsOf, null);
  assert.equal(missing.rows[1]!.priceConverted, undefined);
  assert.equal(missing.stats.priceStats?.min, 110);
  assert.equal(first.stats.priceStats?.min, 100);
  assert.equal(first.rows[2]!.priceConverted, undefined);
  assert.deepEqual((await search(quote(1.25), 'USD', 105)).order, ['CAD']);
  assert.deepEqual((await search(undefined, 'CAD', 130)).order, ['CAD']);
  assert.deepEqual((await search(undefined, 'CAD')).stats.priceStats,
    { min: 125, median: 125, max: 125, currency: 'CAD' });
  for (const source of [quote(1.25, now - 3600_001), quote(1.25, now + 86400_000), () => { throw new Error(); }]) {
    assert.deepEqual((await search(source, 'USD', 105)).order, []);
  }
  assert.equal(tryConvert({ currency: 'CAD', amount: 136 }, 'USD'), undefined);
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.equal(tryConvert({ currency: 'CAD', amount: 136 }, 'USD')?.amount, 100);
});
