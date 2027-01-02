import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runSearch } from '../../../../packages/engine/src/orchestrator.ts';
import { ProviderRegistry, defineProvider, providerFetchJson } from '../../../../packages/providers/src/index.ts';
import { Ledger } from '../../../server/src/inventory/ledger.ts';
import { registerInventory } from '../../../server/src/inventory/routes.ts';
import { registerSavedSearches } from '../../../server/src/saved/routes.ts';
import { registerSearch } from '../../../server/src/search-routes.ts';
import { initialSearch, reduceSearch } from '../../src/lib/search-state.ts';
import { copyFilters } from '../../src/lib/saved.ts';
import { toSearchQuery } from '../../src/lib/query.ts';
import { flatten, ids, instant } from './cases.mjs';

const fastify = createRequire(new URL('../../../server/package.json', import.meta.url))('fastify');
const endpoint = id => 'https://synthetic.invalid/' + id;
const elapsed = start => Math.round((performance.now() - start) * 10) / 10;

export function checkIds(stage, actual, expected) {
  const missing = expected.filter(id => !actual.includes(id));
  const unexpected = actual.filter(id => !expected.includes(id));
  assert.deepEqual(actual.toSorted(), expected.toSorted(), stage + ' ' + JSON.stringify({ missing, unexpected }));
  return { missing, unexpected };
}

async function inject({ app, query }) {
  const start = await app.inject({ method: 'POST', url: '/api/search', payload: query });
  assert.equal(start.statusCode, 202);
  const stream = await app.inject('/api/search/' + start.json().searchId + '/stream');
  assert.equal(stream.statusCode, 200);
  const events = stream.body.trim().split('\n\n').map(frame => JSON.parse(frame.slice(6)));
  const state = events.reduce(reduceSearch, initialSearch);
  assert.equal(state.status, 'done');
  assert.ok(state.final);
  return { events, visible: ids(flatten(state.rows)) };
}

function inspect(ledger, test, engine, result, now) {
  const snapshots = events => events.filter(e => e.type === 'results.snapshot').map(e => e.rows);
  assert.equal(snapshots(engine).length, 1);
  const [rows] = snapshots(engine);
  const final = flatten(rows);
  const evidence = {
    engine: checkIds('engine', ids(final), test.expected),
    stream: checkIds('stream', ids(flatten(snapshots(result.events)[0])), test.expected),
    visible: checkIds('visible', result.visible, test.expected),
  };
  assert.equal(rows.length, test.groups);
  assert.deepEqual(snapshots(result.events), JSON.parse(JSON.stringify([rows])));
  const completion = result.events.at(-1);
  assert.equal(completion.type, 'search.completed');
  assert.equal(completion.inventory.status, 'stored');
  assert.equal(completion.stats.resultCount, test.groups);
  assert.equal(completion.stats.providersFailed, 0);
  const unknownShipping = ids(final.filter(l => !l.totalPrice && !l.shipping.localPickupOnly));
  assert.deepEqual(unknownShipping, test.unknownShipping);
  // Collection precedes filtering. Reconcile the entire input, including non-matches.
  const raw = new Map(Object.entries(test.feeds).flatMap(([id, items]) =>
    items.map(row => [id + ':' + row.externalId, row])));
  const inventory = ledger.inventory({}, now).items;
  const key = row => row.provider + ':' + row.externalId;
  evidence.retained = checkIds('reopened', inventory.map(key), [...raw.keys()]);
  assert.equal(ledger.summary().observations, raw.size);
  assert.equal(completion.inventory.observed, raw.size);
  const manualAlerts = ledger.alerts.page().items.length;
  assert.equal(manualAlerts, 0, 'manual searches cannot alert');
  for (const row of inventory) {
    const input = raw.get(key(row));
    assert.equal(row.data.url, input.url);
    assert.equal(row.data.price.amount, input.price);
    assert.equal(row.data.price.currency, 'USD');
    assert.equal(row.observedMs, instant);
    assert.equal(row.lifecycle.state, Date.parse(input.auction?.endsAt) <= now ? 'ended' : 'verified_active');
    const valuation = ledger.compare(row.offerId, {
      destination: 'US', currency: 'USD', quantity: 1, from: instant, through: now,
    });
    assert.equal(valuation.cheapest, null, 'incomplete delivered costs cannot win');
    assert.equal(valuation.groups.find(g => g.kind === 'sale').observations, 0);
    if (row.externalId === 'cheap') assert.equal(row.data.shipping, 'unknown');
    if (row.externalId === 'kit') assert.equal(row.data.specs.memory.modules, 2);
    if (row.externalId === 'gaming') assert.deepEqual(row.data.specs.storage.map(d => d.media), ['nvme', 'hdd']);
    if (input.auction) {
      assert.equal(row.data.currentBid.amount, 42);
      assert.equal(row.data.lotSize, 3);
    }
  }
  const aged = ledger.inventory({}, instant + 900_000).items;
  for (const row of aged) assert.equal(row.lifecycle.state, raw.get(key(row)).auction ? 'ended' : 'stale');
  return {
    evidence, unknownShipping, retained: raw.size, groups: rows.length, manualAlerts,
    incompleteCosts: ids(final), pickupOnly: ids(final.filter(l => l.shipping.localPickupOnly)),
    staleAfter15m: aged.filter(row => row.lifecycle.state === 'stale').length,
    endedAfter15m: aged.filter(row => row.lifecycle.state === 'ended').length,
  };
}

// Process-local clock and transport. Run serially in a dedicated test or CLI process.
// No configurable paths, default registry, scheduler, credentials or external transport.
export async function rehearse(test, exercise = inject) {
  const dir = await mkdtemp(join(tmpdir(), 'pc-scout-rehearsal-'));
  const file = join(dir, 'synthetic.sqlite');
  const { Date: RealDate, fetch } = globalThis;
  const previous = process.env.PC_SCOUT_MODE;
  const app = fastify({ forceCloseConnections: true });
  const sources = new Set(Object.keys(test.feeds));
  const open = () => new Ledger(file, sources, new Map());
  let ledger, closed = false;
  let now = instant;
  const engine = [], calls = [];
  const timings = {};
  const preview = Promise.withResolvers();
  try {
    process.env.PC_SCOUT_MODE = 'live';
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    };
    globalThis.fetch = async url => {
      calls.push(url);
      const id = [...sources].find(source => endpoint(source) === url);
      assert.ok(id, 'unexpected transport');
      return Response.json(test.feeds[id], { headers: { 'cache-control': 'no-store' } });
    };
    ledger = open();
    const saved = ledger.saved.save({ name: 'Synthetic ' + test.name, enabled: false, intervalMinutes: 60,
      query: { ...test.filters, includeProviders: ['ebay-us'] } });
    const query = JSON.parse(JSON.stringify(toSearchQuery(copyFilters(saved.query))));
    const providers = [...sources].map(id => defineProvider({
      definition: { id, name: 'Synthetic ' + id, tier: 'T1', cost: 'free_open', category: 'retailer',
        regions: ['US'], kinds: ['pc', 'part'], nativeFacets: [], rateLimit: { rps: 100 } },
      fetch: ctx => providerFetchJson(endpoint(id), { providerId: id, signal: ctx.signal, rps: 100, retries: 0 }),
    }));
    if (test.advanceAtPreview) providers.push(defineProvider({
      definition: { ...providers[0].definition, id: 'clock', name: 'Synthetic clock' },
      async fetch(ctx) {
        if (exercise !== inject) await Promise.race([preview.promise, new Promise((_, reject) =>
          ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }))]);
        now += test.advanceAtPreview;
        return [];
      },
    }));
    const registry = new ProviderRegistry(providers);
    registerSavedSearches(app, ledger.saved, false, undefined, ledger.alerts);
    registerInventory(app, ledger, null);
    app.get('/api/providers', async () => providers.map(p => p.definition));
    app.get('/api/health', async () => ({ mode: 'live' }));
    registerSearch(app, ledger, 'live', () => {}, options => {
      const start = performance.now();
      return runSearch({ ...options, registry, maxConcurrent: 1, onEvent(event) {
        if (event.type === 'results.batch' && event.matchedIds.length) timings.firstMs ??= elapsed(start);
        if (event.type === 'results.snapshot') timings.finalMs = elapsed(start);
        engine.push(event);
        options.onEvent(event);
      } });
    });
    const result = await exercise({ app, query, test, preview: preview.resolve,
      age: () => { now = instant + 900_000; } });
    const submitted = engine[0].query;
    for (const [key, value] of Object.entries(test.filters)) assert.deepEqual(submitted[key], value, key);
    assert.deepEqual(calls, [...sources].map(endpoint));
    if (test.advanceAtPreview) assert.deepEqual(engine.find(e => e.type === 'results.batch').matchedIds, ['lab:closing']);
    await app.close();
    closed = true;
    ledger.close();
    ledger = undefined;
    ledger = open();
    return { scenario: test.name, synthetic: true, ...timings, ...inspect(ledger, test, engine, result,
      instant + (test.advanceAtPreview ?? 0)) };
  } finally {
    preview.resolve();
    try {
      if (!closed) await app.close();
      ledger?.close();
    } finally {
      globalThis.Date = RealDate;
      globalThis.fetch = fetch;
      if (previous === undefined) delete process.env.PC_SCOUT_MODE;
      else process.env.PC_SCOUT_MODE = previous;
      await rm(dir, { recursive: true, force: true, maxRetries: 4 });
    }
  }
}
