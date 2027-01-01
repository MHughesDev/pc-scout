import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runSearch } from '@pc-scout/engine';
import { bucketFor, defaultRegistry } from '@pc-scout/providers';
import type { SearchQuery } from '@pc-scout/core';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger } from '../src/inventory/ledger.js';
import { CollectionWorker } from '../src/saved/worker.js';
import { validateQuery } from '../src/saved/validation.js';
import { providerInfo } from '../src/sources.js';

const bidProwl = defaultRegistry.get('bidprowl')!;
const query: SearchQuery = {
  mode: 'pc', q: 'PowerEdge', listingTypes: ['auction'], includeProviders: ['bidprowl'], excludeLots: false,
};
const row = {
  id: '11223344-1234-4123-8123-123456789abc', title: 'Dell PowerEdge R730 Server',
  bidprowl_url: 'https://bidprowl.com/listing/synthetic-test-lot', category: 'electronics', status: 'active',
  current_bid_cents: 10205, num_bids: 3, starting_bid_cents: 1000, buy_now_cents: 20000,
  bid_is_per_unit: false, quantity: 8, quantity_approx: false, quantity_unit: 'item', unit_bid_cents: 1276,
  state: 'MO', city: 'Joplin', end_date: '2099-02-28T12:00:00.000Z',
  image_url: 'private', source_url: 'private', description: 'private', zip: 'private',
};

// Exercise parser and recovery with a simulated permission and synthetic wire
// responses only. Production registration stays disabled.
function mock(t: TestContext, listings: unknown[]) {
  const wasEnabled = bidProwl.definition.enabled;
  bidProwl.definition.enabled = true;
  t.after(() => { bidProwl.definition.enabled = wasEnabled; });
  const old = { ...process.env };
  t.after(() => {
    for (const key of ['PC_SCOUT_MODE', 'PC_SCOUT_SCHEDULED']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  t.mock.method(bucketFor('bidprowl.com', 1), 'acquire', async () => {});
  const posts = t.mock.fn();
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://bidprowl.com/robots.txt') return new Response('User-agent: *\nAllow: /');
    posts();
    return Response.json({
    jsonrpc: '2.0', id: 1,
    result: { content: [{ type: 'text', text: JSON.stringify({ total: listings.length, page: 1, listings }) }] },
    });
  });
  return posts;
}

test('the BidProwl access hold blocks new watches, live and doctor requests but allows restoring old scopes', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => assert.fail('Disabled source contacted'));
  assert.equal(providerInfo(bidProwl).readiness, 'disabled');
  assert.match(providerInfo(bidProwl).disabledReason!, /robots/);
  assert.equal(bidProwl.supports(query), false);
  assert.throws(() => validateQuery(query));
  assert.deepEqual(validateQuery(query, 'restore'), query);
  assert.equal((await runSearch({ query, onEvent() {} })).providersPlanned, 0);
  assert.equal((await bidProwl.probe!(AbortSignal.timeout(1000))).state, 'disabled');
  assert.equal(network.mock.callCount(), 0);
});

test('BidProwl explicitly scopes the live planner, schedule and targeted doctor probe', async t => {
  const network = mock(t, [row]);
  assert.equal(providerInfo(bidProwl).requiresKeyword, true);
  assert.equal(bidProwl.supports(query), true);
  assert.equal(bidProwl.supports({ ...query, endingWithinHours: 4 }), true);
  for (const patch of [{ q: ' ' }, { q: 'Bearer credential' }, { regions: ['CA'] }, { listingTypes: ['fixed'] },
    { excludeLots: true }, { radiusKm: 25 }, { listedWithinHours: 1 }, { hasImages: true }, { localPickupOnly: true }]) {
    const scoped = { ...query, ...patch } as SearchQuery;
    assert.throws(() => validateQuery(scoped));
    assert.equal((await runSearch({ query: scoped, onEvent() {} })).providersPlanned, 0);
  }
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.equal((await bidProwl.probe!(AbortSignal.timeout(1000))).state, 'unprobed');
  assert.equal(network.mock.callCount(), 0);
  process.env.PC_SCOUT_MODE = 'live';
  assert.equal((await bidProwl.probe!(AbortSignal.timeout(1000))).state, 'usable');
  assert.equal(network.mock.callCount(), 1);
});

test('BidProwl requires a live whole-lot bid, credible US electronics link, activity, UTC deadline and matching title', async t => {
  const invalid = [
    { status: 'ended' }, { end_date: '2000-01-01T00:00:00Z' }, { end_date: '2099-02-29T00:00:00Z' },
    { end_date: '2099-01-01' }, { start_date: '2099-01-01T00:00:00Z' }, { end_date: '2099-01-01T25:00:00Z' },
    { category: 'vehicles' }, { num_bids: 0 }, { num_bids: null }, { bid_is_per_unit: true },
    { bid_is_per_unit: undefined }, { current_bid_cents: null }, { current_bid_cents: 0.1 },
    { current_bid_cents: 0 }, { current_bid_cents: '125' }, { currency: 'CAD' }, { id: '' }, { state: 'ON' },
    { title: 'PowerEdge Cable Cover' }, { title: 'PowerEdge Server Rack' }, { title: 'Dell Laptop' },
    { bidprowl_url: 'https://bidprowl.com.example.org/listing/test' }, { bidprowl_url: row.bidprowl_url + '?key=private' },
  ];
  const data = [row, row, null, ...invalid.map(patch => ({ ...row, ...patch }))];
  mock(t, data);
  const db = new Ledger(':memory:', new Set(['bidprowl']));
  t.after(() => db.close());
  const onEvent = collectRun(db, { id: 'auction', startedMs: Date.now(), kind: 'pc', mode: 'live' }, () => assert.fail());
  const stats = await runSearch({ query, onEvent });
  const quality = stats.byProvider[0]!.quality!;
  assert.equal(quality.sourceRows, data.length);
  assert.equal(quality.extractionRejected, invalid.length + 1);
  assert.equal(quality.duplicates, 1);
  assert.equal(stats.totalKept, 1);
  const [app] = db.inventory().items;
  const item = app!.data;
  assert.equal(item.url, row.bidprowl_url);
  assert.equal(item.listingType, 'auction');
  assert.deepEqual(item.currentBid, { amount: 102.05, currency: 'USD' });
  assert.deepEqual(item.price, item.currentBid);
  assert.equal(item.bids, 3);
  assert.equal(item.openingBid?.amount, 10);
  assert.equal(item.buyItNow?.amount, 200);
  assert.equal(item.endsAt, row.end_date);
  assert.equal(item.quantity, undefined);
  assert.equal(item.isLot, true);
  assert.equal(item.lotSize, 8);
  assert.equal(item.lotSizeSource, 'structured');
  assert.equal(item.shipping, 'unknown');
  assert.equal(item.delivered, undefined);
  assert.equal(item.condition, undefined);
  assert.equal(item.sellerType, 'unknown');
  assert.equal(item.subdivision, 'MO');
  assert.equal(app!.lifecycle?.state, 'verified_active');
  assert.equal(db.quality().providers[0]!.current.networkMatches, 1);
  assert.doesNotMatch(JSON.stringify(item), /private/);
});

test('scheduled part searches retain changing bids across restart, never infer stock from lots or prices from builds', async t => {
  const gpu = { ...row, title: 'RTX A2000 Graphics Card', quantity_approx: true, quantity: 30 };
  const listings = [gpu, { ...row, title: 'Dell Desktop Computer with RTX A2000 Graphics Card' }];
  const calls = mock(t, listings);
  process.env.PC_SCOUT_SCHEDULED = '1';
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-bids-'));
  const open = () => new Ledger(join(dir, 'bids.sqlite'), new Set(['bidprowl']));
  let db = open();
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const start = Date.now();
  const watch = db.saved.save({
    name: 'Graphics', intervalMinutes: 60, enabled: true,
    query: { ...query, mode: 'part', q: 'RTX', category: 'gpu' },
  }, undefined, start, () => 0);
  const settings = db.alerts.settings(watch.id);
  db.alerts.configure(watch.id, { ...settings, rule: { ...settings.rule, enabled: true } });
  let offset = 0;
  async function tick() {
    const worker = new CollectionWorker(db.queue, { now: () => Date.now() + offset });
    assert.equal(await worker.tick(), true);
    assert.equal(await worker.tick(), false);
  }
  await tick();
  db.close();
  db = open();
  assert.equal(db.alerts.page().items[0]?.latestUrl, row.bidprowl_url);
  assert.equal(db.alerts.page().items[0]?.change.basis, 'bid');
  offset += 3600_000;
  gpu.current_bid_cents = 11150;
  await tick();
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(db.summary().offers, 1);
  assert.equal(db.summary().observations, 2);
  const samples = db.history(1).items.map(x => x.data);
  assert.deepEqual(samples.map(x => x.price.amount), [111.50, 102.05]);
  assert.ok(samples.every(x => x.category === 'gpu' && x.lotSize === undefined && !x.quantity));
});
