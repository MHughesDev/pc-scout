import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { identifierStatus, identifiers, itemToken, reconcile, refreshIdentifiers, refreshSellerIds } from '../src/market/storage/identifiers.js';
import { installStorage, loadStorage, storageFolder } from '../src/market/storage/store.js';
import { DailyWorker, dailyEnabled, registerDaily } from '../src/market/daily.js';
import { refreshDaily } from '../src/market/daily-refresh.js';
import { dayMs } from '../src/market/daily-state.js';
import { registerStorage } from '../src/market/storage/routes.js';
import { bundledStorage, page, sha } from '../src/market/storage/release.js';

const publication = '2027-01-02T03:00:00-08:00';
const now = Date.parse('2027-01-02T20:00:00Z');
const sample = { category: 'nvme', name: 'Test 1TB', capacity_gb: 1000, price_usd: 150,
  price_per_unit_usd: 150, unit: 'TB', seller: 'Amazon', last_checked: publication,
  url: 'https://www.amazon.com/dp/B000000001?tag=unwanted' };
const source = {
  name: '1TB.us storage price per terabyte index', url: page, license: 'CC BY 4.0',
  license_url: 'https://creativecommons.org/licenses/by/4.0/', updated: publication,
  scope: 'New retail listings from known US retailers only. No used or marketplace listings.',
  unit_note: 'price_per_unit_usd is USD per TB (decimal) for storage and USD per GB for RAM; price_usd includes listed shipping, not tax.',
  rows: 1, items: [sample],
};

test('the real licensed snapshot has 240 scoped IDs, a two-title alias and no inferred IDs for other dates', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerStorage(app, null);
  const book = loadStorage(null);
  const rows = book.rows.filter(row => row.date === book.meta.through);
  const scoped = identifiers(null, book.meta.through, rows)!;
  const { checked, matched, identified, distinct, conflicting } = scoped.coverage;
  assert.deepEqual([checked, matched, identified, distinct, conflicting], [book.meta.published, 248, 241, 240, 0]);
  assert.equal(new Set([...scoped.byRow.keys()].map(row => row.seller)).size, 8);
  assert.throws(() => identifiers(null, book.meta.through, [...rows].reverse()));
  const shared = [...scoped.byRow.values()].filter(entry => entry.shared);
  assert.equal(shared.length, 2);
  const path = '/api/market/storage?q=' + shared[0]!.token;
  const result = (await app.inject(path)).json();
  assert.equal(result.total, 2);
  assert.equal(result.items[0].identifier.token, result.items[1].identifier.token);
  assert.equal(result.coverage.observations, 6483);
  assert.equal((await app.inject(path + '&date=2026-12-31')).json().total, 0);
  assert.doesNotMatch(JSON.stringify(result), /amazon\.com|[?&]tag=/);
});

test('a known seller, exact product path and consistent variant are mandatory', () => {
  assert.equal(itemToken('Amazon', sample.url), 'B000000001');
  for (const url of [sample.url.replace('https:', 'http:'), sample.url.replace('www.', 'private@www.'),
    sample.url.replace('.com', '.com.invalid'), sample.url + '&variant=2', sample.url + '#fragment']) {
    assert.equal(itemToken('Amazon', url), undefined);
  }
  assert.equal(itemToken('Walmart', sample.url), undefined);
  const url = 'https://www.bestbuy.com/site/example/1234567.p';
  assert.equal(itemToken('Best Buy', url + '?skuId=1234567'), '1234567');
  assert.equal(itemToken('Best Buy', url + '?skuId=1234568'), undefined);
  assert.equal(itemToken('Best Buy', 'https://www.bestbuy.com/product/family/J123456789'), undefined);
});

test('only a matching licensed publication can supplement an existing sample, once per day across writers', async t => {
  t.mock.method(Date, 'now', () => now);
  const folder = mkdtempSync(join(tmpdir(), 'pc-ids-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const base = bundledStorage();
  const bytes = Buffer.concat([base.bytes, Buffer.from('2027-01-02,nvme,Test 1TB,1000,150.00,150.00,TB,Amazon\r\n')]);
  installStorage({ bytes, meta: { through: '2027-01-02', published: publication, collected: now,
    digest: sha(bytes), count: 6544 } }, folder);
  const book = loadStorage(folder);
  for (const patch of [{ license: 'NC' }, { rows: 2 }, { updated: '2027-01-01' }, { items: [{ ...sample, price_usd: 149 }] },
    { items: [{ ...sample, last_checked: '2027-01-01' }] }]) {
    assert.throws(() => reconcile({ ...source, ...patch }, book, now));
  }
  const requests: string[] = [];
  const request = async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(init?.redirect, 'error');
    requests.push(String(url));
    return String(url).endsWith('robots.txt') ? new Response('User-agent: *\nAllow: /') : Response.json(source);
  };
  const results = await Promise.all([refreshIdentifiers(folder, request), refreshIdentifiers(folder, request)]);
  assert.deepEqual(results.map(r => r.status), ['updated', 'skipped']);
  assert.deepEqual(requests, ['https://1tb.us/robots.txt', page + '1tb-prices.json']);
  const app = Fastify();
  t.after(() => app.close());
  registerStorage(app, folder);
  const result = (await app.inject('/api/market/storage')).json();
  assert.equal(result.items[0].identifier.token, 'B000000001');
  assert.doesNotMatch(JSON.stringify(result), /unwanted|amazon\.com/);
  writeFileSync(join(folder, 'ids-2027-01-02.json'), 'invalid');
  const reopened = Fastify();
  t.after(() => reopened.close());
  registerStorage(reopened, folder);
  const after = (await reopened.inject('/api/market/storage')).json();
  assert.equal(after.total, 1);
  assert.equal(after.identifierWarning, true);
  assert.equal(after.items[0].identifier, undefined);
});

test('policy denial stops ahead of the licensed export', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-01-01T21:00:00Z'));
  const folder = mkdtempSync(join(tmpdir(), 'pc-deny-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const calls: string[] = [];
  await assert.rejects(refreshIdentifiers(folder, async url => {
    calls.push(String(url));
    return new Response('User-agent: *\nDisallow: /data/');
  }), /policy/);
  assert.deepEqual(calls, ['https://1tb.us/robots.txt']);
});

const allowed = 'User-agent: *\nAllow: /';
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-enrich-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clock = { at: now };
  const time = () => clock.at;
  t.mock.method(Date, 'now', time);
  const folder = storageFolder(root);
  const status = () => identifierStatus(root, time());
  const base = bundledStorage();
  let bytes = base.bytes, count = base.meta.count;
  function advance(items = [sample]) {
    const day = new Date(time()).toISOString().slice(0, 10);
    const published = day + 'T03:00:00-08:00';
    const csv = items.map(item => [day, item.category, item.name, item.capacity_gb, item.price_usd.toFixed(2),
      item.price_per_unit_usd.toFixed(2), item.unit, item.seller].join(',') + '\r\n').join('');
    bytes = Buffer.concat([bytes, Buffer.from(csv)]);
    count += items.length;
    installStorage({ bytes, meta: { through: day, published, collected: time(), digest: sha(bytes), count } }, folder);
    return { ...source, updated: published, rows: items.length, items: items.map(item => ({ ...item, last_checked: published })) };
  }
  return { clock, folder, root, time, status, advance };
}
const response = (payload: unknown, headers: Record<string, string> = {}): typeof fetch =>
  async url => String(url).endsWith('robots.txt') ? new Response(allowed) : Response.json(payload, { headers });

test('the seller worker independently opts in, waits for today’s archive and shares its reservation with the CLI', async t => {
  const f = setup(t);
  assert.equal(dailyEnabled('identifiers', { PC_SCOUT_MODE: 'live', PC_SCOUT_STORAGE_AUTO: '1' }), false);
  assert.equal(dailyEnabled('identifiers', { PC_SCOUT_MODE: 'fixtures', PC_SCOUT_STORAGE_IDS_AUTO: '1' }), false);
  assert.equal(dailyEnabled('storage', { PC_SCOUT_MODE: 'live', PC_SCOUT_STORAGE_IDS_AUTO: '1' }), false);
  for (const [key, value] of Object.entries({ PC_SCOUT_MODE: 'live', PC_SCOUT_STORAGE_IDS_AUTO: '1' })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const calls: string[] = [];
  const request: typeof fetch = async url => { calls.push(String(url)); return response(source)(url); };
  const worker = new DailyWorker('identifiers', f.root, f.time, request);
  const second = new DailyWorker('identifiers', f.root, f.time, request);
  t.after(() => Promise.all([worker.close(), second.close()]));
  await worker.tick();
  assert.equal((await refreshSellerIds({ root: f.root, request })).status, 'skipped');
  assert.equal(f.status().ready, false);
  assert.equal(f.status().attemptedDay, null);
  assert.deepEqual(readdirSync(f.root), []);
  f.clock.at = Date.parse('2027-01-02T12:59:59Z');
  f.advance();
  await worker.tick();
  assert.equal(f.status().due, false);
  assert.deepEqual(calls, []);
  f.clock.at += 1000;
  assert.equal(f.status().due, true);
  const [, , manual] = await Promise.all([worker.tick(), second.tick(), refreshIdentifiers(f.folder, request)]);
  assert.equal(manual.status, 'skipped');
  assert.deepEqual(calls, ['https://1tb.us/robots.txt', page + '1tb-prices.json']);
  const state = f.status();
  assert.deepEqual([state.state, state.resolved, state.withheld, state.distinct, state.eligible], ['checked', 1, 0, 1, 1]);
  assert.equal(state.verifiedDay, '2027-01-02');
  assert.equal(state.collected, f.time());
  assert.equal(state.lastVerified, f.time());
  assert.equal(state.due, false);
  assert.equal((await refreshSellerIds({ root: f.root, request })).status, 'skipped');
  assert.equal(calls.length, 2);
});

test('a cached new export is retained without verifying or copying IDs across days and conflicts lose IDs', async t => {
  const f = setup(t);
  const first = f.advance();
  const save = (request: typeof fetch) => refreshSellerIds({ root: f.root, request });
  const original = await save(response(first));
  assert.equal(original.status, 'checked');
  assert.equal(original.added, 1);
  f.clock.at += dayMs;
  const next = f.advance([
    sample,
    { ...sample, name: 'Second 1TB', price_usd: 80, price_per_unit_usd: 80 },
    { ...sample, name: 'Third 1TB', url: 'https://www.amazon.com/dp/B000000003' },
  ]);
  const before = f.status();
  assert.equal(before.collected, null);
  assert.equal(before.resolved, null);
  assert.equal(before.withheld, null);
  const current = await save(response(next, { 'X-Cache': 'HIT' }));
  assert.equal(current.status, 'cached');
  assert.deepEqual([current.added, current.eligible, current.resolved, current.withheld, current.conflicting], [1, 3, 1, 2, 1]);
  const state = f.status();
  assert.equal(state.collected, f.time());
  assert.equal(state.lastVerified, now);
  assert.equal(state.verifiedDay, '2027-01-02');
  assert.equal(state.state, 'cached');
  assert.equal(state.lastAddition, f.time());
  const record = readFileSync(join(f.folder, 'ids-2027-01-03.json'), 'utf8');
  assert.doesNotMatch(record, /amazon\.com|unwanted/);
  const recovered = setup(t);
  recovered.advance();
  recovered.clock.at += dayMs;
  recovered.advance(next.items);
  writeFileSync(join(recovered.folder, 'ids-2027-01-03.json'), record);
  recovered.clock.at += 60_000;
  const replay = await refreshSellerIds({ root: recovered.root, request: response(next) });
  assert.equal(replay.status, 'checked');
  assert.equal(replay.added, 0);
  assert.equal(recovered.status().lastAddition, null);
  assert.equal(recovered.status().collected, f.time());
  assert.equal(recovered.status().lastVerified, recovered.time());
});

test('a partial export, mismatched publication or conflicting replacement never verifies a sale or a new ID', async t => {
  const f = setup(t);
  f.advance();
  const saved = await refreshSellerIds({ root: f.root, request: response(source) });
  assert.equal(saved.status, 'checked');
  const prior = readFileSync(join(f.folder, 'ids-2027-01-02.json'));
  const recovered = setup(t);
  recovered.advance();
  writeFileSync(join(recovered.folder, 'ids-2027-01-02.json'), prior);
  const other = { ...source, items: [{ ...sample, url: 'https://www.amazon.com/dp/B000000008' }] };
  await assert.rejects(refreshSellerIds({ root: recovered.root, request: response(other) }), /conflicting/);
  assert.equal(recovered.status().lastVerified, null);
  assert.equal(recovered.status().state, 'failed');
  assert.deepEqual(readFileSync(join(recovered.folder, 'ids-2027-01-02.json')), prior);
  assert.throws(() => reconcile({ ...source, rows: 2, items: [sample, sample] }, loadStorage(f.folder), f.time()));
  recovered.clock.at += dayMs;
  recovered.advance();
  await assert.rejects(refreshSellerIds({ root: recovered.root, request: response(source) }), /conflicting/);
  assert.equal(recovered.status().resolved, null);
});

test('storage and seller checks both respect HTTP Retry-After and a stale publisher cannot acquire today’s slot', async t => {
  const f = setup(t);
  f.advance();
  let calls = 0;
  const denied = async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'retry-after': '172800' } });
  };
  await assert.rejects(refreshSellerIds({ root: f.root, request: denied }), /429/);
  f.clock.at += dayMs;
  f.advance();
  assert.equal(f.status().next, now + 2 * dayMs);
  assert.equal((await refreshDaily('storage', { root: f.root, request: denied })).status, 'skipped');
  assert.equal((await refreshIdentifiers(f.folder, denied)).status, 'skipped');
  assert.equal(calls, 1);
  f.clock.at += dayMs;
  assert.equal((await refreshIdentifiers(f.folder, denied)).status, 'skipped');
  f.advance();
  await assert.rejects(refreshDaily('storage', { root: f.root, request: denied }), /429/);
  assert.equal((await refreshSellerIds({ root: f.root, request: denied })).status, 'skipped');
  assert.equal(calls, 2);
  assert.equal(f.status().retryAfter, now + 4 * dayMs);
});

test('seller status is local, reports the measured release and has no side effects', async t => {
  const f = setup(t);
  t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected provider request'));
  const app = Fastify();
  t.after(() => app.close());
  registerDaily(app, null);
  const reply = await app.inject('/api/market/daily/identifiers');
  assert.equal(reply.statusCode, 200);
  assert.equal(reply.headers['cache-control'], 'no-store');
  const state = reply.json();
  assert.equal(state.enabled, false);
  assert.equal(state.next, null);
  assert.equal(state.ready, false);
  assert.equal(state.lastVerified, null);
  assert.deepEqual([state.eligible, state.resolved, state.withheld, state.distinct], [248, 241, 7, 240]);
  assert.deepEqual(readdirSync(f.root), []);
});

test('cancelled and midnight-crossing identifier downloads cannot publish a stale file', async t => {
  const f = setup(t);
  f.advance();
  const stop = new AbortController();
  const read = response(source);
  f.clock.at = Date.parse('2027-01-02T23:59:59Z');
  const late: typeof fetch = async url => {
    if (String(url).endsWith('.json')) f.clock.at += 2000;
    return read(url);
  };
  await assert.rejects(refreshSellerIds({ root: f.root, request: late }), /conflicting/);
  assert.equal(f.status().state, 'failed');
  assert.equal(f.status().resolved, null);
  f.clock.at = now + dayMs;
  f.advance();
  await assert.rejects(refreshSellerIds({ root: f.root, signal: stop.signal, request: async url => {
    assert.equal(url, 'https://1tb.us/robots.txt');
    stop.abort();
    return new Response(allowed);
  } }));
  assert.equal(f.status().state, 'interrupted');
  assert.equal(f.status().lastVerified, null);
  assert.equal((await refreshSellerIds({ root: f.root, request: read })).status, 'skipped');
  assert.deepEqual(readdirSync(f.folder).filter(name => name.startsWith('ids-')), []);
});
