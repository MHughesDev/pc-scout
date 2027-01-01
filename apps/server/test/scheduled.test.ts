import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultRegistry, defineProvider, providerFetch, ProviderRegistry } from '@pc-scout/providers';
import { Ledger } from '../src/inventory/ledger.js';
import { LEASE_MS, requestLimits } from '../src/saved/queue.js';
import { CollectionWorker } from '../src/saved/worker.js';

const start = Date.UTC(2026, 2, 1);
const HOUR = 3600_000;
const first = 'ebay-us';
const second = 'mercadolibre-ar';
const zero = () => 0;
const input = (providers = [second], q = 'DDR5') => ({
  name: 'Memory', query: { mode: 'part', category: 'memory', q, includeProviders: providers },
  intervalMinutes: 60, enabled: true,
});
const offer = { id: 'memory', title: 'DDR5 2x16GB RAM', price: 120, currency_id: 'USD',
  permalink: 'https://articulo.mercadolibre.com.ar/MLA-123-memory' };

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-scheduled-'));
  const file = join(dir, 'inventory.sqlite');
  const connections = new Set<Ledger>();
  const open = () => {
    const db = new Ledger(file, new Set([first, second]));
    connections.add(db);
    return db;
  };
  const close = (db: Ledger) => { db.close(); connections.delete(db); };
  const before = { PC_SCOUT_MODE: process.env.PC_SCOUT_MODE, PC_SCOUT_SCHEDULED: process.env.PC_SCOUT_SCHEDULED };
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_SCHEDULED = '1';
  const clock = { ms: start };
  const now = () => clock.ms;
  const calls: string[] = [];
  let answer = async (_url: string, _init: RequestInit) => Response.json({ results: [offer, offer] });
  // Every network entry point is replaced, including the real adapter in the hourly test.
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    return answer(url, init);
  });
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const db of connections) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const registry = new ProviderRegistry([first, second].map(id => defineProvider({
    definition: { ...defaultRegistry.get(id)!.definition, credentials: undefined },
    async fetch(ctx) {
      await providerFetch('https://offline.invalid/' + id, { providerId: id, rps: 100, retries: 0, signal: ctx.signal });
      return [{ externalId: 'memory', price: 120, currency: 'USD', title: offer.title, url: offer.permalink }];
    },
  })));
  const worker = (db: Ledger, global = 240, source = 30) =>
    new CollectionWorker(db.queue, { now, random: zero, registry, limits: { global, source } });
  return { file, open, close, calls, clock, now, worker, respond: (fn: typeof answer) => { answer = fn; } };
}

test('real engine + mocked marketplace collect hourly, collapse missed slots and deduplicate repeated rows', async t => {
  const original = { ...process.env };
  process.env.MELI_ACCESS_TOKEN = 'mock-token';
  process.env.PC_SCOUT_MLA_APPROVAL = 'search-and-history';
  t.after(() => {
    for (const key of ['MELI_ACCESS_TOKEN', 'PC_SCOUT_MLA_APPROVAL']) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  const f = fixture(t);
  const db = f.open();
  const saved = db.saved.save(input(), undefined, start, () => 0.5);
  assert.equal(saved.nextRunMs, start + 15_000);
  const worker = new CollectionWorker(db.queue, { now: f.now });
  assert.equal(await worker.tick(), false);
  f.clock.ms += 15_000;
  assert.equal(await worker.tick(), true);
  assert.equal(db.summary()!.observations, 1);
  assert.equal(db.saved.list().items[0]!.status, 'completed');
  assert.equal(await worker.tick(), false);
  f.close(db);
  f.clock.ms += HOUR;
  const reopened = f.open();
  const resumed = new CollectionWorker(reopened.queue, { now: f.now });
  assert.equal(await resumed.tick(), true);
  assert.equal(reopened.summary()!.offers, 1);
  assert.equal(reopened.history(1).items.length, 2);
  f.clock.ms += 18 * HOUR;
  assert.equal(await resumed.tick(), true);
  assert.equal(await resumed.tick(), false);
  assert.equal(f.calls.length, 3);
  assert.equal(new Set(reopened.history(1).items.map(row => row.runId)).size, 3);
  assert.equal(reopened.saved.list().items[0]!.nextRunMs, f.now() + HOUR);
});

test('one lease across connections, stale results fenced, completed sources skipped after crash', async t => {
  const f = fixture(t);
  const a = f.open(), b = f.open();
  const search = input([first, second]);
  const record = a.saved.save(search, undefined, start, zero);
  const job = a.queue.claim(start)!;
  assert.equal(b.queue.claim(start + LEASE_MS - 1), undefined);
  // A label edit does not reset an in-flight job.
  b.saved.save({ ...search, name: 'Renamed', revision: record.revision }, record.id, start);
  assert.ok(a.queue.owns(job, start));
  f.clock.ms += LEASE_MS;
  const reclaimed = b.queue.claim(f.now())!;
  assert.equal(reclaimed.runId, job.runId);
  assert.notEqual(reclaimed.token, job.token);
  a.queue.release(job);
  assert.ok(b.queue.owns(reclaimed, f.now()));
  b.queue.release(reclaimed);
  assert.ok(await f.worker(b).tick());
  assert.equal(b.history(1).items[0]?.runId, job.runId);
  const interrupted = b.queue.claim(f.now())!;
  assert.equal(interrupted.provider, second);
  f.close(b);
  f.close(a);
  const reopened = f.open();
  assert.equal(await f.worker(reopened).tick(), false);
  f.clock.ms += LEASE_MS;
  assert.ok(await f.worker(reopened).tick());
  assert.equal(reopened.history(2).items[0]?.runId, interrupted.runId);
  assert.equal(reopened.summary()!.observations, 2);
  assert.equal(reopened.saved.list().items[0]?.status, 'completed');
  assert.deepEqual(f.calls.map(u => new URL(u).pathname), ['/' + first, '/' + second]);
});

test('blocked adapter cannot overlap or write through cancellation, deletion or shutdown', async t => {
  const f = fixture(t);
  const a = f.open(), b = f.open();
  const record = a.saved.save(input(), undefined, start, zero);
  const worker = f.worker(a);
  const other = f.worker(b);
  const block = async () => {
    const entered = Promise.withResolvers<void>();
    f.respond(async (_url, init) => {
      entered.resolve();
      return new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      });
    });
    const pending = worker.tick();
    await entered.promise;
    assert.equal(await worker.tick(), false);
    assert.equal(await other.tick(), false);
    return { pending };
  };
  const one = await block();
  b.saved.pause(record.id, 1);
  worker.cancelIfRevoked(record.id);
  await one.pending;
  assert.equal(await other.tick(), false);
  b.saved.save({ ...input(), revision: 2 }, record.id, start, zero);
  const two = await block();
  b.saved.delete(record.id, 3);
  worker.cancelIfRevoked(record.id);
  await two.pending;
  b.saved.save(input(), undefined, start, zero);
  const three = await block();
  await worker.stop();
  await three.pending;
  assert.equal(a.summary()!.runs, 0);
  f.respond(async () => Response.json({}));
  assert.ok(await other.tick());
  assert.equal(a.summary()!.observations, 1);
});

test('offline retry and Retry-After persist across restarts, other providers still progress', async t => {
  const f = fixture(t);
  const db = f.open();
  db.saved.save(input([first, second]), undefined, start, zero);
  f.respond(async url => {
    if (url.endsWith(first)) throw new Error('secret=never-store');
    return Response.json({});
  });
  const worker = f.worker(db);
  assert.ok(await worker.tick());
  assert.ok(await worker.tick());
  assert.equal(db.summary()!.observations, 1);
  assert.equal(db.saved.list().items[0]?.nextRunMs, start + 30_000);
  assert.doesNotMatch(JSON.stringify(db.recentRuns()), /never-store/);
  f.close(db);
  const resumed = f.open();
  f.respond(async () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
  f.clock.ms += 30_000;
  assert.ok(await f.worker(resumed).tick());
  assert.equal(resumed.saved.list().items[0]!.nextRunMs, start + 150_000);
  f.close(resumed);
  const last = f.open();
  last.saved.save(input([first], 'other'), undefined, f.now(), zero);
  assert.ok(await f.worker(last).tick()); // another search defers without network
  assert.equal(f.calls.length, 3);
  f.clock.ms += 119_999;
  assert.equal(await f.worker(last).tick(), false);
  f.respond(async () => Response.json({}));
  f.clock.ms++;
  assert.ok(await f.worker(last).tick());
  assert.ok(await f.worker(last).tick());
  assert.equal(last.summary()!.observations, 3);
  assert.equal(last.saved.list().items.every(item => item.status === 'completed'), true);
});

test('rolling caps survive restarts and concurrent schedulers without charging another source', async t => {
  const f = fixture(t);
  const a = f.open(), b = f.open();
  for (const [id, q] of [[first, 'a'], [first, 'b'], [second, 'c']] as const) {
    a.saved.save(input([id], q), undefined, f.clock.ms++, zero);
  }
  await Promise.all([f.worker(a, 2, 1).tick(), f.worker(b, 2, 1).tick()]);
  assert.ok(await f.worker(a, 2, 1).tick());
  assert.equal(f.calls.length, 2);
  assert.equal(new Set(f.calls).size, 2);
  f.close(a);
  f.close(b);
  const db = f.open();
  assert.equal(await f.worker(db, 2, 1).tick(), false);
  assert.equal(db.summary()!.observations, 2);
  f.clock.ms += HOUR;
  await Promise.all([f.worker(db, 1).tick(), f.worker(f.open(), 1).tick()]);
  assert.equal(f.calls.length, 3);
  assert.equal(db.summary()!.observations, 3);
  assert.throws(() => requestLimits({ PC_SCOUT_REQUESTS_PER_HOUR: '0' }));
  assert.throws(() => requestLimits({ PC_SCOUT_SOURCE_PER_HOUR: '1e6' }));
});

test('checkpoint and observations roll back together on write failure and recover under the original ID', async t => {
  const f = fixture(t);
  const db = f.open();
  db.saved.save(input(), undefined, start, zero);
  const raw = new DatabaseSync(f.file);
  try {
    raw.exec("CREATE TRIGGER interrupt BEFORE INSERT ON observations BEGIN SELECT RAISE(ABORT, 'crash'); END");
    await assert.rejects(f.worker(db).tick(), /crash/);
    assert.equal(db.summary()!.runs, 0);
    const id = raw.prepare('SELECT run_id FROM saved_sources').get()!.run_id;
    assert.equal(db.saved.list().items[0]!.lastRunMs, null);
    raw.exec('DROP TRIGGER interrupt');
    f.clock.ms += LEASE_MS;
    assert.ok(await f.worker(f.open()).tick());
    assert.equal(db.history(1).items[0]?.runId, id);
    assert.equal(db.summary()!.observations, 1);
  } finally { raw.close(); }
});

test('no work in demo or without server opt-in, and invalid restored filters fail closed', async t => {
  const f = fixture(t);
  const db = f.open();
  const row = db.saved.save(input(), undefined, start, zero);
  const worker = f.worker(db);
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.equal(await worker.tick(), false);
  process.env.PC_SCOUT_MODE = 'live';
  delete process.env.PC_SCOUT_SCHEDULED;
  assert.equal(await worker.tick(), false);
  process.env.PC_SCOUT_SCHEDULED = '1';
  const raw = new DatabaseSync(f.file);
  raw.exec("UPDATE saved_searches SET query = '{}'");
  raw.close();
  assert.equal(await worker.tick(), false);
  assert.equal(db.saved.list().items[0]?.status, 'invalid');
  db.saved.pause(row.id, 2);
  assert.equal(f.calls.length, 0);
  assert.equal(db.summary()!.runs, 0);
});

test('exhausted retries close the window, and the next hour can collect again', async t => {
  const f = fixture(t);
  const db = f.open();
  db.saved.save(input(), undefined, start, zero);
  f.respond(async () => { throw new Error('offline'); });
  const worker = f.worker(db);
  for (const offset of [0, 30_000, 90_000]) {
    f.clock.ms = start + offset;
    assert.ok(await worker.tick());
    assert.equal(await worker.tick(), false);
  }
  assert.equal(db.saved.list().items[0]?.status, 'failed');
  assert.equal(db.saved.list().items[0]?.nextRunMs, start + HOUR);
  assert.equal(db.summary()!.runs, 3);
  f.respond(async () => Response.json({}));
  f.clock.ms = start + HOUR;
  assert.ok(await worker.tick());
  assert.equal(db.saved.list().items[0]?.status, 'completed');
  assert.equal(db.summary()!.observations, 1);
});

test('background pump runs independently of interactive sessions and stops cleanly', async t => {
  const f = fixture(t);
  const db = f.open();
  db.saved.save(input(), undefined, start, zero);
  const worker = f.worker(db);
  const completed = Promise.withResolvers<void>();
  const timer = setTimeout(() => completed.reject(new Error('Background worker stalled')), 5000);
  f.respond(async () => {
    setImmediate(() => completed.resolve());
    return Response.json({});
  });
  try {
    worker.start();
    worker.start();
    await completed.promise;
    await worker.stop();
    assert.equal(db.summary()!.observations, 1);
    f.clock.ms += HOUR;
    assert.equal(await worker.tick(), false);
    assert.equal(f.calls.length, 1);
  } finally {
    clearTimeout(timer);
    await worker.stop();
  }
});

test('a multi-hour source cooldown never throttles healthy siblings in later windows', async t => {
  const f = fixture(t);
  const db = f.open();
  db.saved.save(input([first, second]), undefined, start, zero);
  f.respond(async url => url.endsWith(first)
    ? new Response(null, { status: 503, headers: { 'Retry-After': '10800' } })
    : Response.json({}));
  for (let hour = 0; hour < 3; hour++) {
    f.clock.ms = start + hour * HOUR;
    const worker = f.worker(db);
    assert.ok(await worker.tick());
    assert.ok(await worker.tick());
    assert.equal(await worker.tick(), false);
    assert.equal(db.saved.list().items[0]?.status, 'partial');
    assert.equal(db.saved.list().items[0]?.nextRunMs, f.now() + HOUR);
  }
  assert.equal(f.calls.filter(url => url.endsWith(first)).length, 1);
  assert.equal(f.calls.filter(url => url.endsWith(second)).length, 3);
  assert.equal(db.summary()!.observations, 3);
});

test('a malformed restored checkpoint cannot starve the next due search', async t => {
  const f = fixture(t);
  const db = f.open();
  const bad = db.saved.save(input(), undefined, start, zero);
  const job = db.queue.claim(start)!;
  db.queue.release(job);
  const raw = new DatabaseSync(f.file);
  raw.exec('DELETE FROM saved_sources');
  raw.close();
  db.saved.save(input([first]), undefined, ++f.clock.ms, zero);
  const worker = f.worker(db);
  assert.ok(await worker.tick());
  assert.equal(db.saved.list().items.find(row => row.id === bad.id)?.status, 'invalid');
  assert.equal(await worker.tick(), false);
  assert.equal(db.summary()!.observations, 1);
  assert.equal(f.calls.length, 1);
});

test('a late response from an expired worker cannot commit after the replacement worker', async t => {
  const f = fixture(t);
  const a = f.open(), b = f.open();
  a.saved.save(input(), undefined, start, zero);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<Response>();
  f.respond(async () => { entered.resolve(); return release.promise; });
  const slow = f.worker(a).tick();
  await entered.promise;
  f.clock.ms += LEASE_MS;
  f.respond(async () => Response.json({}));
  try { assert.ok(await f.worker(b).tick()); }
  finally { release.resolve(Response.json({})); }
  await slow;
  assert.equal(a.summary()!.runs, 1);
  assert.equal(a.summary()!.observations, 1);
  assert.equal(a.saved.list().items[0]?.status, 'completed');
});

test('temporary contention after one HTTP response retries only the write and preserves the completion clock', async t => {
  const f = fixture(t);
  const db = f.open(), locker = new DatabaseSync(f.file);
  t.after(() => locker.close());
  db.saved.save(input(), undefined, start, zero);
  let released = false;
  f.respond(async () => {
    locker.exec('BEGIN IMMEDIATE');
    // The synchronous busy timeout must elapse before this callback can run.
    // Releasing during the asynchronous backoff lets the same response commit.
    setTimeout(() => {
      f.clock.ms += 2000;
      locker.exec('ROLLBACK');
      released = true;
    }, 0);
    return Response.json({});
  });
  assert.ok(await f.worker(db).tick());
  assert.equal(released, true);
  assert.equal(f.calls.length, 1);
  assert.equal(locker.prepare('SELECT count(*) AS n FROM scheduled_requests').get()!.n, 1);
  assert.equal(db.summary().observations, 1);
  assert.equal(db.recentRuns()[0]!.finishedMs, start);
});

test('lease expiry during the writer wait blocks both a new reservation and stale completion', async t => {
  const f = fixture(t);
  const db = f.open(), locker = new DatabaseSync(f.file);
  t.after(() => locker.close());
  db.saved.save(input(), undefined, start, zero);
  const job = db.queue.claim(start)!;
  job.clock = () => start + LEASE_MS;
  assert.throws(() => db.queue.reserve(job, { global: 1, source: 1 }, start), /Lease lost/);
  assert.throws(() => db.queue.defer(job, start, start + HOUR), /Lease lost/);
  db.queue.release(job);
  f.respond(async () => {
    locker.exec('BEGIN IMMEDIATE');
    setTimeout(() => {
      f.clock.ms += LEASE_MS;
      locker.exec('ROLLBACK');
    }, 0);
    return Response.json({});
  });
  await f.worker(db).tick();
  assert.equal(f.calls.length, 1);
  assert.equal(db.summary().observations, 0);
  assert.equal(db.queue.claim(f.now())!.runId, job.runId);
});
