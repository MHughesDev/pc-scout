import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { ProviderRegistry, retailProvider } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { CollectionWorker } from '../src/saved/worker.js';

function source(t: TestContext) {
  for (const [key, value] of Object.entries({ PC_SCOUT_MODE: 'live', PC_SCOUT_SCHEDULED: '1',
    BESTBUY_API_KEY: 'mock', PC_SCOUT_BESTBUY_BACKFILL: '1' })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const dir = mkdtempSync(join(tmpdir(), 'scout-pages-'));
  const file = join(dir, 'inventory.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const now = Date.now();
  const time = { value: now };
  const open = () => new Ledger(file, new Set(['bestbuy']));
  const registry = new ProviderRegistry([retailProvider('bestbuy', JSON.stringify({ bestbuy: {
    route: 'api', region: 'US', currency: 'USD', permission: 'collection-comparison-and-history',
    until: new Date(now + 120_000).toISOString(),
  } }))]);
  // Simulate an existing private schedule restored before this test registry
  // was loaded. The adapter still checks the grant and credentials on each run.
  const setup = open();
  setup.close();
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.prepare(`INSERT INTO saved_searches(id, owner, revision, format, name, query, interval_min, enabled, next_ms, status)
    VALUES('watch','local',1,1,'Parts',?,15,1,?,'scheduled')`).run(JSON.stringify({
    mode: 'part', category: 'memory', q: 'DDR5', includeProviders: ['bestbuy'], perProviderLimit: 1,
  }), now);
  const calls: number[] = [];
  const feed = { cache: false, total: 3, wrong: false };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const target = new URL(url);
    const page = Number(target.searchParams.get('page'));
    calls.push(page);
    assert.equal(target.origin, 'https://api.bestbuy.com');
    assert.equal(target.searchParams.get('sort'), 'sku.asc');
    const sku = page + 100;
    return Response.json({ currentPage: feed.wrong ? 999 : page, totalPages: feed.total, products: [
      { sku, name: 'DDR5 32GB RAM', url: 'https://www.bestbuy.com/site/ram/' + sku + '.p',
        salePrice: 100, onlineAvailability: true },
    ] }, { headers: feed.cache ? { Age: '120' } : {} });
  });
  const step = async (delta = 15 * 60_000) => {
    const ledger = open();
    try {
      const worker = new CollectionWorker(ledger.queue, {
        registry, limits: { source: 10, global: 10 }, now: () => time.value, random: () => 0,
      });
      assert.equal(await worker.tick(), true);
      assert.equal(await worker.tick(), false);
      time.value += delta;
      return { ...ledger.summary(), queue: ledger.queue.summary(time.value), status: ledger.saved.list().items[0]!.status };
    } finally { ledger.close(); }
  };
  const next = () => db.prepare('SELECT next_page FROM scheduled_pages_v1').get()?.next_page;
  return { db, calls, time, step, next, feed };
}

test('authorized sorted pages resume after restart, cached tails cannot advance, and final pages wrap', async t => {
  const f = source(t);
  const first = await f.step();
  assert.equal(first.status, 'partial');
  assert.equal(first.queue.pageCheckpoints, 1);
  assert.equal(f.next(), 2);
  f.feed.cache = true;
  assert.equal((await f.step()).observations, 1);
  assert.equal(f.next(), 2);
  f.feed.cache = false;
  assert.equal((await f.step()).offers, 2);
  assert.equal(f.next(), 3);
  const last = await f.step();
  assert.equal(last.offers, 3);
  assert.equal(last.status, 'partial');
  assert.equal(f.next(), undefined);
  await f.step();
  assert.deepEqual(f.calls, [1, 2, 2, 3, 1]);
  f.db.exec("UPDATE saved_searches SET enabled=0, next_ms=NULL WHERE id='watch'");
  assert.equal(f.next(), undefined);
});

test('cursor lifetime, scope reset and operator opt-out always restart at page one', async t => {
  const f = source(t);
  await f.step(25 * 3600_000);
  assert.equal(f.next(), 2);
  await f.step();
  f.db.exec('UPDATE saved_searches SET interval_min=16');
  assert.equal(f.next(), undefined);
  await f.step(16 * 60_000);
  assert.equal(f.next(), 2);
  delete process.env.PC_SCOUT_BESTBUY_BACKFILL;
  await f.step();
  assert.equal(f.next(), undefined);
  assert.deepEqual(f.calls, [1, 1, 1, 1]);
});

test('a mismatched page cannot advance or renew a checkpoint and the five-page cap forces a reset', async t => {
  const f = source(t);
  f.feed.total = 99;
  await f.step();
  assert.equal(f.next(), 2);
  f.feed.wrong = true;
  const drift = await f.step();
  assert.equal(drift.observations, 1);
  assert.equal(f.next(), 2);
  f.feed.wrong = false;
  for (let i = 2; i <= 5; i++) await f.step();
  assert.deepEqual(f.calls, [1, 2, 2, 3, 4, 5]);
  assert.equal(f.next(), undefined);
});

test('legacy page and rotated credential revalidate from page one before replacing the compatibility offset', async t => {
  const f = source(t);
  f.db.prepare("INSERT INTO scheduled_pages_v1 VALUES('watch',3,?)").run(f.time.value);
  const first = await f.step();
  assert.equal(first.observations, 1);
  assert.equal(f.next(), 2);
  const read = () => f.db.prepare('SELECT * FROM scheduled_pages_v2').get()!;
  const before = read();
  assert.equal(before.after_id, 101);
  assert.equal(before.revision, 1);
  process.env.BESTBUY_API_KEY = 'rotated-token';
  const rotated = await f.step();
  assert.equal(rotated.offers, 1);
  assert.equal(rotated.observations, 2);
  assert.notEqual(read().binding, before.binding);
  assert.doesNotMatch(JSON.stringify(read()), /rotated-token|mock|https:/);
  assert.equal((await f.step()).offers, 2);
  assert.deepEqual(f.calls, [1, 1, 2]);
});
