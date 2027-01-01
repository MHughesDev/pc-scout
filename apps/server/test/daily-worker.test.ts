import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { DailyWorker, dailyEnabled, publicationHistory, registerDaily } from '../src/market/daily.js';
import { refreshDaily } from '../src/market/daily-refresh.js';
import { dailyStatus, dayMs } from '../src/market/daily-state.js';
import { catalogFolder, installCatalog } from '../src/market/catalog/store.js';

const start = Date.parse('2027-01-05T13:00:00Z');

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-worker-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [key, value] of Object.entries({ PC_SCOUT_MODE: 'live', PC_SCOUT_CATALOG_AUTO: '1', PC_SCOUT_STORAGE_AUTO: '0' })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const time = { at: start };
  const now = () => time.at;
  const folder = catalogFolder(root);
  return { root, folder, time, now, status: () => dailyStatus(folder, now()) };
}

test('opt-in is independent by publisher, separate from weekly and search jobs, and requires live mode', async t => {
  const f = fixture(t);
  assert.equal(dailyEnabled('storage'), false);
  assert.equal(dailyEnabled('catalog'), true);
  for (const env of [
    { PC_SCOUT_MODE: 'fixtures', PC_SCOUT_STORAGE_AUTO: '1', PC_SCOUT_CATALOG_AUTO: '1' },
    { PC_SCOUT_MODE: 'live', PC_SCOUT_MARKET_AUTO: '1', PC_SCOUT_SCHEDULED: '1' },
  ]) {
    assert.equal(dailyEnabled('catalog', env), false);
    assert.equal(dailyEnabled('storage', env), false);
  }
  const denied = new DailyWorker('storage', f.root, f.now, async () => assert.fail('no consent'));
  await denied.tick();
  await denied.close();
  assert.deepEqual(readdirSync(f.root), []);
});

test('workers, the manual command and restarts respect the publication hour and shared retry delay', async t => {
  const f = fixture(t);
  let calls = 0;
  const request = async () => { calls++; return new Response(null, { status: 503, headers: { 'Retry-After': '172800' } }); };
  const a = new DailyWorker('catalog', f.root, f.now, request);
  const b = new DailyWorker('catalog', f.root, f.now, request);
  f.time.at--;
  await a.tick();
  assert.equal(calls, 0);
  assert.equal(f.status().next, start);
  f.time.at++;
  const attempts = await Promise.allSettled([a.tick(), b.tick()]);
  assert.equal(attempts.filter(r => r.status === 'rejected').length, 1);
  assert.equal(calls, 1);
  assert.equal(f.status().next, start + dayMs * 2);
  await a.close();
  await b.close();
  f.time.at += dayMs;
  const resumed = new DailyWorker('catalog', f.root, f.now, request);
  await resumed.tick();
  assert.equal((await refreshDaily('catalog', { ...f, request })).status, 'skipped');
  f.time.at += dayMs;
  await assert.rejects(resumed.tick(), /503/);
  assert.equal(calls, 2);
  await resumed.close();
});

test('shutdown aborts a pending policy request, retains the daily attempt and does not schedule more work', async t => {
  const f = fixture(t);
  const entered = Promise.withResolvers<void>();
  const request: typeof fetch = async (_url, options) => {
    entered.resolve();
    return new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(new Error('stopped'))));
  };
  const updater = new DailyWorker('catalog', f.root, f.now, request);
  const done = assert.rejects(updater.tick());
  await entered.promise;
  await updater.close();
  await done;
  assert.equal(f.status().state, 'interrupted');
  assert.equal(f.status().lastVerified, null);
  assert.equal((await refreshDaily('catalog', { ...f, request })).status, 'skipped');
  f.time.at += dayMs;
  await updater.tick();
  assert.equal(f.status().attempted, start);
});

test('manifest reports internal gaps separately from unobserved trailing days and withholds uncertain gaps', t => {
  const f = fixture(t);
  const csv = readFileSync(new URL('../src/market/catalog/2027-01-01.csv', import.meta.url), 'utf8');
  const bytes = Buffer.from(csv.replaceAll('2027-01-01', '2027-01-03'));
  installCatalog(bytes, createHash('sha256').update(bytes).digest('hex'), 210, f.folder, start);
  const data = publicationHistory('catalog', f.folder, start);
  assert.equal(data.backfill, 'latest_only');
  assert.deepEqual(data.missing, [{ from: '2027-01-02', through: '2027-01-02', days: 1 }]);
  assert.deepEqual(data.pending, { from: '2027-01-04', through: '2027-01-04', days: 1 });
  writeFileSync(join(f.folder, '2027-01-02.json'), 'broken');
  const incomplete = publicationHistory('catalog', f.folder, start);
  assert.equal(incomplete.incomplete, true);
  assert.deepEqual(incomplete.missing, []);
  assert.equal(incomplete.pending, null);
  const storage = publicationHistory('storage', null, start);
  assert.equal(storage.backfill, 'full_archive');
  assert.equal(storage.pending?.days, 3);
  assert.deepEqual(storage.missing, []);
});

test('local status endpoint neither creates a folder nor calls a publisher when disabled', async t => {
  const f = fixture(t);
  delete process.env.PC_SCOUT_CATALOG_AUTO;
  t.mock.method(globalThis, 'fetch', async () => assert.fail('network activity'));
  const app = Fastify();
  t.after(() => app.close());
  registerDaily(app, f.root);
  for (const source of ['catalog', 'storage']) {
    const result = await app.inject('/api/market/daily/' + source);
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    const report = result.json();
    assert.equal(report.enabled, false);
    assert.equal(report.next, null);
    assert.equal(report.lastVerified, null);
    assert.equal(report.history.through, '2027-01-01');
  }
  assert.equal((await app.inject('/api/market/daily/wrong')).statusCode, 400);
  assert.deepEqual(readdirSync(f.root), []);
});
