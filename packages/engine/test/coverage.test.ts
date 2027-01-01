import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Provider, RawListing, SearchContext, SearchEvent } from '@pc-scout/core';
import { defineProvider, ProviderRegistry, providerFetch, retryAfterMs } from '@pc-scout/providers';
import { collectPages } from '../../providers/src/runtime/pages.js';
import { runSearch } from '../src/orchestrator.js';

const source = (id: string, search: Provider['search']): Provider => ({
  definition: {
    id, name: id, tier: 'T1', cost: 'free_open', enabled: true, hasLiveFetch: true,
    regions: ['US'], kinds: ['part'], nativeFacets: [], category: 'retailer', rateLimit: { rps: 1 },
  },
  supports: () => true,
  search,
});
const item = (id: string, price = 100): RawListing => ({
  externalId: id, title: 'DDR4 32GB Memory', price,
  url: 'https://shop.example.org/products/' + id,
});
const context = (overrides: Partial<SearchContext> = {}): SearchContext => ({
  query: { mode: 'part' }, signal: new AbortController().signal, now: Date.now,
  budgetMs: 2000, limit: 100, log: () => {}, ...overrides,
});
const ignore = () => {};

test('worker count is independent of source count and an explicit cap accounts for every entry', async () => {
  let inFlight = 0, peak = 0;
  const visited = new Set<string>();
  const providers = Array.from({ length: 35 }, (_, n) =>
    source('s' + n, async () => {
      peak = Math.max(peak, ++inFlight);
      await Promise.resolve();
      visited.add('s' + n);
      inFlight--;
      return { listings: [] };
    }),
  );
  const disabled = source('off', async () => { throw new Error('disabled'); });
  disabled.definition.enabled = false;
  const noMatch = source('unrelated', async () => { throw new Error('ineligible'); });
  noMatch.supports = () => false;
  const registry = new ProviderRegistry([disabled, noMatch, ...providers]);
  const stats = await runSearch({ registry, query: { mode: 'part' }, maxConcurrent: 3, onEvent: ignore });
  assert.equal(peak, 3);
  assert.equal(visited.size, 35);
  assert.ok(visited.has('s34'));
  assert.equal(stats.coverage?.attempted, 35);
  assert.equal(stats.coverage?.registered, 37);
  assert.equal(stats.coverage?.skipped.length, 2);
  assert.equal(stats.coverage?.providersWithOffers, 0);
  const capped = await runSearch({ registry, query: { mode: 'part', maxProviders: 2 }, onEvent: ignore });
  assert.equal(capped.providersPlanned, 2);
  assert.equal(capped.coverage?.skipped.filter((s) => s.reason === 'provider_limit').length, 33);
});

test('deadline ends a hung provider, prevents queued calls and guards against late events', { timeout: 3000 }, async () => {
  let starts = 0;
  let late: SearchContext['progress'];
  const events: SearchEvent[] = [];
  const registry = new ProviderRegistry([
    source('hung', (ctx) => { starts++; late = ctx.progress; return new Promise(() => {}); }),
    source('queued', async () => { starts++; return { listings: [] }; }),
  ]);
  const stats = await runSearch({
    registry, query: { mode: 'part' }, maxConcurrent: 1, budgetMs: 50, onEvent: (e) => events.push(e),
  });
  assert.equal(starts, 1);
  assert.equal(stats.coverage?.attempted, 1);
  assert.deepEqual(stats.byProvider.map((p) => p.state), ['timeout', 'timeout']);
  late?.({ pages: 2 });
  assert.equal(events.at(-1)?.type, 'search.completed');
  const stopped = await runSearch({ registry, query: { mode: 'part' }, signal: AbortSignal.abort(), onEvent: ignore });
  assert.equal(stopped.coverage?.attempted, 0);
  assert.equal(starts, 1);
});

test('provider failures and progress never echo private URLs', async () => {
  const events: SearchEvent[] = [];
  const registry = new ProviderRegistry([
    source('bad', async (ctx) => {
      ctx.progress?.({ phase: 'privateDetails' });
      throw new Error('https://source.example.org/?token=privateDetails');
    }),
  ]);
  await runSearch({ registry, query: { mode: 'part' }, onEvent: (event) => events.push(event) });
  assert.doesNotMatch(JSON.stringify(events), /privateDetails/);
});

test('repeated, overlapping, empty and partial pages stay bounded', async () => {
  let reads = 0;
  const rows = await collectPages(context(), async (n) => {
    reads++;
    return { items: n === 1 ? [] : n === 2 ? [item('a'), item('b')] : [item('b'), item('c')], hasMore: true };
  });
  assert.equal(reads, 4);
  assert.deepEqual(rows.map((r) => r.externalId), ['a', 'b', 'c']);
  reads = 0;
  await collectPages(context(), async () => { reads++; return { items: [], hasMore: true }; });
  assert.equal(reads, 5);
  reads = 0;
  const limited = await collectPages(context({ limit: 1 }), async () => {
    reads++;
    return { items: [item('a'), item('b')], hasMore: true };
  });
  assert.equal(reads, 1);
  assert.equal(limited.length, 1);
  let clock = 0;
  const partial = await collectPages(context({ now: () => clock }), async (n) => {
    clock += 5000;
    return { items: [item(String(n))], hasMore: true };
  });
  assert.deepEqual(partial.map((r) => r.externalId), ['1']);
});

test('partial page results track rejected rows, normalized identities and distinct source hosts', async () => {
  const original = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  try {
    const providers = ['one', 'two'].map((id) => defineProvider({
      definition: source(id, async () => ({ listings: [] })).definition,
      fetch: async (ctx) => collectPages(ctx, async (page) => {
        if (page === 3) throw new Error('offline');
        const items = page === 1 ? [item('a'), { ...item('bad'), price: undefined }] : [item('a'), item('b', 200)];
        return { items, hasMore: true };
      }),
    }));
    const stats = await runSearch({
      registry: new ProviderRegistry(providers), query: { mode: 'part', priceMax: 150 }, onEvent: ignore,
    });
    assert.equal(stats.coverage?.liveOfferHosts, 1);
    assert.equal(stats.coverage?.providersWithOffers, 2);
    assert.equal(stats.coverage?.usableOffers, 4);
    assert.equal(stats.totalKept, 2);
    for (const p of stats.byProvider) {
      assert.equal(p.pages, 2);
      assert.equal(p.truncated, true);
      assert.equal(p.rawReceived, 3);
      assert.equal(p.rejected, 1);
      assert.equal(p.fetched, 2);
      assert.equal(p.postFiltered, 1);
      assert.equal(p.kept, 1);
    }
  } finally {
    if (original === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = original;
  }
});

test('Retry-After accepts seconds or dates and cancellation interrupts long retry waits', { timeout: 3000 }, async (t) => {
  assert.equal(retryAfterMs('5'), 5000);
  assert.equal(retryAfterMs('Thu, 01 Jan 1970 00:00:04 GMT', 1500), 2500);
  assert.equal(retryAfterMs('bogus'), undefined);
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    setTimeout(() => controller.abort(), 15);
    return new Response(null, { status: 429, headers: { 'Retry-After': '30' } });
  });
  await assert.rejects(providerFetch('https://mock.example.org/retry', {
    providerId: 'offline-retry', rps: 1, signal: controller.signal,
  }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('a custom supports hook cannot override an invalid credential scope or use the only search slot', async () => {
  const old = process.env.PC_SCOUT_MODE;
  try {
    process.env.PC_SCOUT_MODE = 'live';
    let called = false;
    const blocked = source('blocked', async () => { called = true; return { listings: [] }; });
    blocked.definition.credentials = { env: [], configured: () => false, free: true, howTo: '' };
    const allowed = source('allowed', async () => ({ listings: [] }));
    const stats = await runSearch({
      registry: new ProviderRegistry([blocked, allowed]), query: { mode: 'part', maxProviders: 1 }, onEvent: ignore,
    });
    assert.equal(called, false);
    assert.equal(stats.byProvider[0]?.providerId, 'allowed');
    assert.equal(stats.coverage?.skipped[0]?.reason, 'needs_credentials');
  } finally {
    if (old === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = old;
  }
});
