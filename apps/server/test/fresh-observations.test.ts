import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runSearch } from '@pc-scout/engine';
import { defineProvider, providerFetch, ProviderRegistry } from '@pc-scout/providers';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger } from '../src/inventory/ledger.js';
import { CollectionWorker } from '../src/saved/worker.js';
import { defaultRule } from '../src/alerts/rules.js';

test('warm policy permits a fresh scheduled alert and an older cached listing cannot replace it after reopen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-fresh-'));
  const file = join(dir, 'history.sqlite');
  const now = Date.UTC(2027, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now });
  const original = { ...process.env };
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const key of ['PC_SCOUT_MODE', 'PC_SCOUT_SCHEDULED']) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_SCHEDULED = '1';
  // Use an installed ID for scope validation, with an entirely synthetic transport.
  const id = 'ebay-us';
  const registry = new ProviderRegistry([defineProvider({
    definition: { id, name: 'Mock feed', category: 'deals', tier: 'T5', cost: 'free_open',
      regions: ['US'], kinds: ['part'], nativeFacets: [], rateLimit: { rps: 10 } },
    async fetch(ctx) {
      const { text } = await providerFetch('https://test-prices.invalid/feed', {
        providerId: id, rps: 10, checkRobots: true, signal: ctx.signal,
      });
      return [{ externalId: 'kit', title: 'DDR5 32GB RAM', url: 'https://store.merchant.org/ram',
        price: Number(text), currency: 'USD', availability: 'active' }];
    },
  })]);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname;
    calls.push(path);
    return new Response(path === '/robots.txt' ? 'User-agent: *\nAllow: /' : String(99 + calls.length));
  });
  const query = { mode: 'part' as const, q: 'DDR5', includeProviders: [id] };
  const interactive = (db: Ledger, runId: string) => runSearch({
    registry, query,
    onEvent: collectRun(db, { id: runId, startedMs: Date.now(), kind: query.mode, mode: 'live' },
      () => assert.fail('Unexpected ledger failure')),
  });
  const db = new Ledger(file, new Set([id]));
  try {
    const initial = await interactive(db, 'first');
    assert.equal(initial.byProvider[0]?.quality?.requests, 2);
    assert.equal(db.inventory().items[0]!.data.price.amount, 101);
    t.mock.timers.tick(1000);
    const saved = db.saved.save({ name: 'Memory', query, enabled: true, intervalMinutes: 15 },
      undefined, Date.now(), () => 0);
    db.alerts.configure(saved.id, { ...db.alerts.settings(saved.id), rule: { ...defaultRule, enabled: true } }, Date.now());
    const worker = new CollectionWorker(db.queue, { registry, limits: { global: 1, source: 1 } });
    assert.ok(await worker.tick());
    assert.equal(db.saved.list().items[0]!.status, 'completed');
    assert.equal(db.alerts.page().items[0]?.change.amount, 102);
    assert.equal(db.queue.blockedUntil(id, { global: 1, source: 1 }, Date.now()), Date.now() + 3600_000);
    await worker.stop();
  } finally { db.close(); }

  t.mock.timers.tick(1000);
  const reopened = new Ledger(file, new Set([id]));
  try {
    const replay = await interactive(reopened, 'cached');
    assert.equal(replay.totalKept, 1);
    assert.equal(replay.byProvider[0]?.quality?.cacheHits, 1);
    assert.equal(replay.byProvider[0]?.quality?.requests, 0);
    assert.deepEqual(calls, ['/robots.txt', '/feed', '/feed']);
    const current = reopened.inventory().items[0]!;
    assert.equal(current.lastSeenMs, now + 1000);
    assert.equal(current.lifecycle?.state, 'verified_active');
    assert.deepEqual(reopened.history(current.offerId).items.map(row => row.data.price.amount), [102, 101]);
    const { current: q, lastUsableMs } = reopened.quality().providers[0]!;
    assert.equal(lastUsableMs, now + 1000);
    assert.equal(q.requests, 3);
    assert.equal(q.cacheHits, 1);
    assert.equal(q.networkMatches, 2);
    assert.equal(q.repeated, 1);
    assert.equal(q.observed, 2);
    assert.equal(q.normalized, q.observed + q.repeated);
    assert.equal(q.unreconciled, 0);

    // Legacy warm-policy and listing hits were indistinguishable. Preserve
    // conservative interpretation of the historical counters after upgrade.
    const raw = new DatabaseSync(file);
    try {
      raw.prepare('UPDATE provider_quality SET cache_hits = 1 WHERE run_id = ?').run(current.runId);
    } finally { raw.close(); }
    assert.equal(reopened.inventory().items[0]?.lifecycle?.evidence, 'cache_possible');
    assert.equal(reopened.quality().providers[0]?.current.networkMatches, 1);
  } finally { reopened.close(); }
});

test('an upstream hit cannot acquire a new capture time in the stream, ledger or diagnostics', async t => {
  const prior = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  const db = new Ledger(':memory:', new Set(['edge']));
  t.after(() => {
    db.close();
    if (prior === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = prior;
  });
  t.mock.method(globalThis, 'fetch', async () => new Response('99', { headers: { Age: '0', 'X-Cache': 'HIT' } }));
  const registry = new ProviderRegistry([defineProvider({
    definition: { id: 'edge', name: 'Fixture', category: 'deals', tier: 'T5', cost: 'free_open',
      regions: ['US'], kinds: ['part'], nativeFacets: [], rateLimit: { rps: 10 } },
    async fetch() {
      const { text } = await providerFetch('https://edge.invalid/ram', { providerId: 'edge', rps: 10 });
      return [{ externalId: 'kit', title: 'DDR5 32GB RAM', url: 'https://store.merchant.org/ram',
        price: Number(text), currency: 'USD', availability: 'active' }];
    },
  })]);
  const collect = collectRun(db, { id: 'test', kind: 'part', mode: 'live', startedMs: Date.now() },
    () => assert.fail('Ledger error'));
  const seen: string[] = [];
  const stats = await runSearch({ registry, query: { mode: 'part' }, onEvent(event) {
    collect(event);
    const item = event.type === 'results.batch' ? event.listings[0]
      : event.type === 'results.snapshot' ? event.rows[0] : undefined;
    if (item && 'price' in item) {
      assert.equal(item.fetchedAt, undefined);
      assert.equal(item.readWarning, 'cached');
      seen.push(event.type);
    }
  } });
  assert.deepEqual(seen, ['results.batch', 'results.snapshot']);
  assert.equal(stats.byProvider[0]?.quality?.cacheHits, 1);
  assert.equal(db.summary().observations, 0);
  assert.equal(db.sourceActivity().measurements.get('edge')?.lastOutcome, 'cached');
  assert.equal(db.quality().providers[0]?.current.repeated, 1);
  assert.equal(db.quality().providers[0]?.current.networkMatches, 0);
});
