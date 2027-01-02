import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_REASONS, type ProviderRunStatus, type SearchEvent } from '@pc-scout/core';
import { defaultRegistry, defineProvider, ProviderRegistry, providerFetchJson, retailProvider } from '@pc-scout/providers';
import { runSearch } from '../src/orchestrator.js';

function live(t: TestContext, response: (url: string) => Response) {
  const previous = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  t.after(() => {
    if (previous === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = previous;
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('/robots.txt')
    ? new Response('User-agent: *\nAllow: /') : response(url));
}

function stores(ids: string[]) {
  return new ProviderRegistry(ids.map(id => id.startsWith('shop-') ? retailProvider(id, JSON.stringify({
    [id]: { permission: 'collection-comparison-and-history', route: 'shopify', region: 'US', currency: 'USD',
      host: id === 'shop-nzxt-bld' ? 'nzxt.com' : id.slice(5) + '.com',
      until: new Date(Date.now() + 60_000).toISOString() },
  })) : defaultRegistry.get(id)!));
}

function reconcile(status: ProviderRunStatus) {
  const q = status.quality;
  assert.ok(q);
  assert.equal(q.sourceRows, q.extractionRejected + q.duplicates + q.capped + (status.rawReceived ?? 0));
  assert.equal(status.rawReceived ?? 0, status.fetched + (status.rejected ?? 0));
  assert.equal(status.fetched, status.kept + (status.postFiltered ?? 0));
  assert.ok(q.unavailable <= status.fetched);
  assert.equal(Object.values(q.reasons).reduce((sum, n) => sum + n, 0),
    q.extractionRejected + (status.rejected ?? 0) + q.layoutErrors);
  assert.ok(Object.keys(q.reasons).every((key) => QUALITY_REASONS.some((reason) => reason === key)));
  return q;
}

test('live variant accounting separates overlap, cap, rejected fields and retained unavailable inventory', async (t) => {
  live(t, () => Response.json({ products: [
    { id: 10, title: 'DDR5 Memory', handle: 'ram', variants: [
      { id: 1, price: '99', available: false }, { id: 1, price: '99' },
      { id: 2, price: '125' }, { id: 3, price: '130' },
      { id: 4, price: '' }, { price: '100' },
    ] },
  ] }));
  const events: SearchEvent[] = [];
  const stats = await runSearch({
    registry: stores(['shop-nzxt-bld']),
    query: { mode: 'part', includeProviders: ['shop-nzxt-bld'], perProviderLimit: 2 },
    onEvent: (event) => events.push(event),
  });
  const status = stats.byProvider[0]!;
  assert.equal(status.truncated, true);
  assert.equal(status.pages, 1);
  assert.equal(status.kept, 1);
  assert.deepEqual(reconcile(status), {
    requests: 2, successfulRequests: 2, cacheHits: 0, sourceRows: 6, extractionRejected: 2, duplicates: 1, capped: 1,
    unavailable: 1, layoutErrors: 0, reasons: { missing_price: 1, missing_id: 1 },
  });
  const batch = events.find((event) => event.type === 'results.batch');
  assert.ok(batch?.type === 'results.batch');
  assert.equal(batch.listings.length, 2);
  assert.equal(batch.listings[0]?.quantity, 0);
  assert.equal(batch.matchedIds?.length, 1);
});

test('concurrent providers distinguish an empty catalog, unsupported layout, parse failure and rejected offers', async (t) => {
  const original = { ...process.env };
  process.env.MELI_ACCESS_TOKEN = 'mock-token';
  process.env.PC_SCOUT_MLA_APPROVAL = 'search-and-history';
  t.after(() => {
    for (const key of ['MELI_ACCESS_TOKEN', 'PC_SCOUT_MLA_APPROVAL']) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  live(t, (url) => {
    switch (new URL(url).hostname) {
      case 'originpc.com': return Response.json({ products: [] });
      case 'maingear.com': return Response.json({ changed: 'private-value' });
      case 'ibuypower.com': return new Response('<private-value>');
      case 'api.mercadolibre.com': {
        const item = { id: 'u', price: 100, currency_id: 'USD', title: 'DDR5', permalink: 'https://articulo.mercadolibre.com.ar/MLA-123-u' };
        return Response.json({ results: [
          { ...item, available_quantity: 0 }, { ...item, id: 'a', currency_id: 'ZZZ' },
          { ...item, id: 'b', permalink: 'javascript:private-value' },
          { ...item, id: null }, { ...item, title: null }, { ...item, price: 0 },
        ] });
      }
      default: throw new Error('Unexpected request');
    }
  });
  const includeProviders = ['shop-originpc', 'shop-maingear', 'shop-ibuypower', 'mercadolibre-ar'];
  const stats = await runSearch({ registry: stores(includeProviders), query: { mode: 'part', includeProviders }, onEvent: () => {} });
  const byId = new Map(stats.byProvider.map((s) => [s.providerId, s]));
  for (const id of includeProviders) {
    const status = byId.get(id)!;
    assert.equal(reconcile(status).requests, id.startsWith('shop-') ? 2 : 1);
    assert.doesNotMatch(JSON.stringify(status), /private-value/);
  }
  const empty = byId.get('shop-originpc')!;
  assert.equal(empty.state, 'done');
  assert.equal(empty.quality?.sourceRows, 0);
  assert.equal(empty.quality?.layoutErrors, 0);
  for (const [id, reason] of [['shop-maingear', 'unsupported_layout'], ['shop-ibuypower', 'parse_drift']] as const) {
    const failed = byId.get(id)!;
    assert.equal(failed.state, 'error');
    assert.equal(failed.quality?.layoutErrors, 1);
    assert.deepEqual(failed.quality?.reasons, { [reason]: 1 });
  }
  const offers = byId.get('mercadolibre-ar')!;
  assert.equal(offers.rawReceived, 2);
  assert.equal(offers.rejected, 1);
  assert.equal(offers.quality?.unavailable, 1);
  assert.deepEqual(offers.quality?.reasons, {
    invalid_link: 1, invalid_currency: 1, missing_id: 1, parse_drift: 1, missing_price: 1,
  });
});

test('attempts include HTTP retries and exclude cached reads', async (t) => {
  let calls = 0;
  live(t, () => ++calls === 1 ? new Response(null, { status: 500 }) : Response.json([]));
  const provider = defineProvider({
    definition: {
      id: 'retry', name: 'Retry', tier: 'T1', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], nativeFacets: [], rateLimit: { rps: 10 },
    },
    async fetch(ctx) {
      const read = () => providerFetchJson<[]>('https://retry.example.org/test', {
        providerId: 'retry', signal: ctx.signal, rps: 10,
      });
      await read();
      return read();
    },
  });
  const stats = await runSearch({
    registry: new ProviderRegistry([provider]), query: { mode: 'part' }, onEvent: () => {},
  });
  const quality = reconcile(stats.byProvider[0]!);
  assert.equal(calls, 2);
  assert.equal(quality.requests, calls);
  assert.equal(quality.retryRequests, 1);
  assert.equal(quality.cacheHits, 1);
});

test('explicit removal and unavailability without quantities reach storage but never preview or match', async (t) => {
  live(t, () => { throw new Error('Unexpected request'); });
  const provider = defineProvider({
    definition: {
      id: 'status', name: 'Status', tier: 'T1', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], nativeFacets: [], rateLimit: { rps: 10 },
    },
    async fetch() {
      return (['active', 'removed', 'unavailable'] as const).map(availability => ({
        externalId: availability, title: 'RAM', price: 99, url: 'https://store.merchant.org/' + availability, availability,
      }));
    },
  });
  const events: SearchEvent[] = [];
  const stats = await runSearch({
    registry: new ProviderRegistry([provider]), query: { mode: 'part' }, onEvent: event => events.push(event),
  });
  const batch = events.find(event => event.type === 'results.batch');
  assert.ok(batch?.type === 'results.batch');
  assert.equal(batch.listings.length, 3);
  assert.deepEqual(batch.matchedIds, ['status:active']);
  assert.equal(stats.totalKept, 1);
  assert.equal(reconcile(stats.byProvider[0]!).unavailable, 2);
});
