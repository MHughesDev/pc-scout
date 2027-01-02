import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeListing, type Listing, type Provider, type SearchEvent, type SearchQuery } from '@pc-scout/core';
import { ProviderRegistry } from '@pc-scout/providers';
import { runSearch } from '../src/orchestrator.js';
import { initialSearch, reduceSearch, visibleRows } from '../../../apps/web/src/lib/search-state.js';
import { DEFAULT_DRAFT, toSearchQuery } from '../../../apps/web/src/lib/query.js';
import { auctionText, priceText, shippingText, safeOutboundUrl } from '../../../apps/web/src/lib/format.js';
import { startSearch, streamSearch } from '../../../apps/web/src/lib/api.js';

function offer(id: string, price: number, url = 'https://shop.example/' + id, source = 'one'): Listing {
  const item = normalizeListing({
    title: 'Corsair 32GB DDR5 (2x16GB) desktop memory kit', externalId: id, url,
    condition: 'new', seller: { name: 'Test seller', type: 'retailer' }, price, freeShipping: true,
  }, { kind: 'part', provider: { id: source, name: source, tier: 'T1' } });
  assert.ok(item);
  return item;
}

function provider(id: string, listings: Listing[]): Provider {
  return {
    definition: { id, name: id, tier: 'T1', cost: 'free_open', enabled: true, regions: ['US'],
      kinds: ['part'], nativeFacets: [], category: 'retailer', rateLimit: { rps: 1 } },
    supports: () => true,
    search: async () => ({ listings }),
  };
}

async function replay(query: SearchQuery, ...providers: Provider[]) {
  const events: SearchEvent[] = [];
  let live = initialSearch;
  const stats = await runSearch({
    query, searchId: 'run-42', registry: new ProviderRegistry(providers),
    onEvent: (event) => {
      events.push(event);
      live = reduceSearch(live, JSON.parse(JSON.stringify(event)));
    },
  });
  const backlog: SearchEvent[] = JSON.parse(JSON.stringify(events));
  const late = backlog.reduce(reduceSearch, initialSearch);
  assert.deepEqual(late, live);
  assert.equal(late.status, 'done');
  assert.equal(late.rows.length, stats.resultCount);
  assert.equal(events.filter((e) => e.type === 'results.snapshot').length, 1);
  assert.equal(events.at(-2)?.type, 'results.snapshot');
  assert.equal(events.at(-1)?.type, 'search.completed');
  assert.ok(events[0]?.type === 'search.started' && events[0].searchId === 'run-42');
  assert.ok(['fixtures', 'live'].includes(events[0].mode!));
  return { events, stats, late };
}

test('previews respect price cap, raw observations survive, final rows replace prior batches', async () => {
  const a = offer('A', 150), b = offer('B', 390);
  const { events, stats, late } = await replay({ mode: 'part', priceMax: 200 }, provider('one', [a, b]));
  const batch = events.find((e) => e.type === 'results.batch')!;
  assert.ok(batch.type === 'results.batch');
  assert.deepEqual(batch.listings.map((l) => l.price.amount), [150, 390]);
  assert.deepEqual(batch.matchedIds, [a.id]);
  assert.deepEqual(late.rows.map((l) => l.id), [a.id]);
  const preview = events.slice(0, events.indexOf(batch) + 1).reduce(reduceSearch, initialSearch);
  assert.deepEqual(preview.rows.map((l) => l.id), [a.id]);
  assert.deepEqual(reduceSearch(preview, batch).rows, preview.rows);
  assert.equal(stats.byProvider[0]?.kept, 1);
  assert.equal(stats.totalFetched, 2);
  assert.equal(stats.totalKept, 1);
  assert.equal(a.score.composite, 0);
  assert.ok(events.some((e) => e.type === 'provider.status' && e.status.state === 'fetching'));
  assert.equal(reduceSearch(late, batch), late);
});

test('empty snapshots clear previews and no eligible providers is a valid empty search', async () => {
  const { events } = await replay({ mode: 'part', priceMax: 10 }, provider('one', [offer('A', 150)]));
  const empty = events.find((e) => e.type === 'results.snapshot')!;
  assert.ok(empty.type === 'results.snapshot');
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(reduceSearch({ ...initialSearch, status: 'running', rows: [offer('B', 1)] }, empty).rows, []);
  assert.equal((await replay({ mode: 'part' })).late.rows.length, 0);
});

test('one cutoff applies to interleaved groups and singles, including page overlap', async () => {
  const url = 'https://shop.example/offer-shared';
  const a = offer('A', 150, url);
  const b = offer('B', 149, url, 'two');
  const singleton = { ...offer('C', 80), title: 'Different kit', cleanTitle: 'Different kit' };
  const query = { mode: 'part', sort: 'price_asc' } as const;
  const sources = [provider('one', [a, a, singleton]), provider('two', [b])];
  const { stats, late } = await replay(query, ...sources);
  assert.equal(stats.totalKept, 3);
  assert.equal(stats.duplicatesMerged, 1);
  assert.equal(late.rows[0]?.id, singleton.id);
  const row = late.rows[1]!;
  assert.ok('primary' in row);
  assert.equal(row.primary.id, b.id);
  assert.equal(row.sources.length, 2);
  assert.equal(visibleRows(late.rows, false, 2).length, 2);
  assert.equal(new Set(visibleRows(late.rows, false, 10).map((r) => r.id)).size, 3);
  const one = await replay({ ...query, limit: 1 }, ...sources);
  assert.deepEqual(one.late.rows.map((r) => r.id), [singleton.id]);
  const separate = await replay({ ...query, groupDuplicates: false }, ...sources);
  assert.deepEqual(separate.late.rows.map((r) => r.id), [singleton.id, b.id, a.id]);
  assert.equal(separate.stats.duplicatesMerged, 0);
});

test('form maps RAM and auction settings and clears incompatible category filters', () => {
  const draft = {
    ...DEFAULT_DRAFT, mode: 'part' as const, category: 'memory' as const,
    memoryTypes: ['DDR5' as const], moduleCount: 2, memoryTotalMinGB: 32, memorySpeedMin: 4800,
    memoryFormFactors: ['UDIMM' as const], includeShippingInPrice: true, priceMax: 300,
    listingTypes: ['auction' as const], endingWithinHours: 4, cpuBrands: ['AMD'],
  };
  const q = toSearchQuery(draft);
  assert.ok(q.mode === 'part');
  assert.equal(q.moduleCount, 2);
  assert.equal(q.memorySpeedMin, 4800);
  assert.deepEqual(q.memoryFormFactors, ['UDIMM']);
  assert.deepEqual(q.memoryTypes, ['DDR5']);
  assert.equal(q.priceMax, 300);
  assert.equal(q.includeShippingInPrice, true);
  assert.equal(q.endingWithinHours, 4);
  assert.equal(q.cpuBrands, undefined);
  const cpu = toSearchQuery({ ...draft, category: 'cpu', listingTypes: ['fixed'] });
  assert.ok(cpu.mode === 'part');
  assert.deepEqual(cpu.cpuBrands, ['AMD']);
  assert.equal(cpu.moduleCount, undefined);
  assert.equal(cpu.endingWithinHours, undefined);
});

test('rendered cost and bid details distinguish missing, free and paid shipping', () => {
  const a = offer('A', 150);
  assert.equal(shippingText(a), 'Free shipping');
  assert.equal(shippingText({ ...a, shipping: { free: false } }), 'Shipping unknown');
  assert.match(shippingText({ ...a, shipping: { free: false, cost: { amount: 5, currency: 'USD' } },
    totalPrice: { amount: 155, currency: 'USD' } }), /155\.00/);
  assert.match(auctionText({ ...a, listingType: 'auction', auction: { bids: 3, endsAt: '2035-06-12T10:00:00Z' } }), /3 bids.*2035/);
  assert.match(priceText({ ...a, price: { amount: 20, currency: 'EUR' } }), /€/);
  assert.equal(safeOutboundUrl('javascript:void(0)'), undefined);
  assert.equal(safeOutboundUrl('https://fixture.invalid/'), undefined);
  assert.equal(safeOutboundUrl(a.url), a.url);
});

test('transport failures and missing snapshots never signal success', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(startSearch({ mode: 'pc' }), /503/);
  let source!: FakeSource;
  class FakeSource {
    onerror?: () => void;
    closed = false;
    constructor() { source = this; }
    close() { this.closed = true; }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource');
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: FakeSource });
  try {
    const received: SearchEvent[] = [];
    streamSearch('test', (event) => received.push(event));
    source.onerror?.();
    assert.equal(source.closed, true);
    assert.equal(received[0]?.type, 'search.error');
    const { stats } = await replay({ mode: 'part' });
    assert.equal(reduceSearch({ ...initialSearch, status: 'running' }, { type: 'search.completed', stats }).status, 'error');
  } finally {
    if (original) Object.defineProperty(globalThis, 'EventSource', original);
    else Reflect.deleteProperty(globalThis, 'EventSource');
  }
});

test('schema predicates reconcile streamed and final results and count missing evidence', async () => {
  const { events, late } = await replay({
    mode: 'part', category: 'memory', attributeFilters: { 'memory.modules': 2, 'memory.ecc': null },
  }, provider('one', [offer('kit', 125)]));
  assert.equal(late.rows.length, 1);
  const facets = events.find(e => e.type === 'facets.updated');
  assert.equal(facets?.counts['hardware.memory.memory.modules']?.title, 1);
  assert.equal(facets?.counts['hardware.memory.memory.ecc']?.unknown, 1);
  const other = await replay({ mode: 'part', category: 'memory',
    attributeFilters: { 'memory.modules': 4 } }, provider('one', [offer('kit', 125)]));
  assert.equal(other.late.rows.length, 0);
});

test('full depth precedes stream cutoff and breaks equal price ties by scoped identity', async () => {
  for (const ids of [['b','c','a'],['c','a','b']]) {
    const sources = ids.map(id => provider(id,[offer(id,100, 'https://shop.example/'+id,id)]));
    let ranking:string[]=[];
    const stats = await runSearch({
      query:{mode:'part',limit:1,sort:'price_asc',groupDuplicates:false},
      registry:new ProviderRegistry(sources),onEvent:()=>{},
      retainRanked(rows,size){ assert.equal(size,1); ranking=rows.map(r=>r.id); return 'page-key'; },
    });
    assert.deepEqual(ranking,[...ranking].sort());
    assert.equal(ranking.length,3);
    assert.equal(stats.resultCount,1);
    assert.equal(stats.depth?.outsideSnapshot,2);
    assert.equal(stats.depth?.normalized,3);
    assert.equal(stats.depth?.pages?.total,3);
  }
});
