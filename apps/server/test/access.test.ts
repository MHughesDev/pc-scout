import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { runSearch } from '@pc-scout/engine';
import { ProviderRegistry } from '@pc-scout/providers';
import { localServer, loopbackHost } from '../src/access.js';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { registerSavedSearches } from '../src/saved/routes.js';
import { registerSearch } from '../src/search-routes.js';

const browser = { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' };
const search = { method: 'POST', url: '/api/search', payload: { mode: 'part', q: 'DDR5' } } as const;

function fixture(t: TestContext, token?: string) {
  const app = localServer({ token });
  const ledger = new Ledger(':memory:', new Set());
  app.addHook('onClose', async () => ledger.close());
  t.after(() => app.close());
  registerInventory(app, ledger);
  registerSavedSearches(app, ledger.saved, false);
  registerSearch(app, ledger, 'fixtures', () => assert.fail('fixture write'), opts =>
    runSearch({ ...opts, registry: new ProviderRegistry([]) }));
  return { app, ledger };
}

test('refuse remote binds, non-loopback peers, hostile hosts and cross-origin traffic', async t => {
  for (const host of ['0.0.0.0', '::', '192.0.2.1', 'my-server']) assert.throws(() => loopbackHost(host));
  assert.equal(loopbackHost('localhost'), '127.0.0.1');
  assert.equal(loopbackHost('::1'), '::1');
  const { app } = fixture(t);
  for (const headers of [
    { host: 'localhost.example.com' }, { host: '127.0.0.1.example.com:8787' },
    { ...browser, origin: 'null' }, { ...browser, origin: 'https://localhost:5173' }, { ...browser, origin: 'http://localhost:9999' },
    { ...browser, origin: 'https://other.invalid' }, { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' },
  ]) {
    assert.equal((await app.inject({ ...search, headers })).statusCode, 403);
  }
  const url = '/api/inventory';
  assert.equal((await app.inject({ url, remoteAddress: '192.0.2.1', headers: { 'x-forwarded-for': '127.0.0.1' } })).statusCode, 403);
  assert.equal((await app.inject({ url, remoteAddress: '::1', headers: { host: '[::1]:8787' } })).statusCode, 200);
  assert.equal((await app.inject({ url, headers: browser })).headers['cache-control'], 'no-store');
});

test('separate users have separate credentials, histories and search stores', async t => {
  for (const token of ['', 'too short', 'a'.repeat(33) + ' ']) assert.throws(() => localServer({ token }));
  const a = 'a'.repeat(32), b = 'b'.repeat(32);
  const alice = fixture(t, a);
  const bob = fixture(t, b);
  alice.ledger.record({
    id: 'alice-private', mode: 'live', kind: 'part', startedMs: 1, finishedMs: 2,
    outcome: 'completed', providers: [], batches: new Map(),
  });
  const headers = { authorization: 'Bearer ' + a };
  const bobHeaders = { authorization: 'Basic ' + Buffer.from('scout:' + b).toString('base64') };
  const started = await alice.app.inject({ ...search, headers });
  assert.equal(started.statusCode, 202);
  const stream = '/api/search/' + started.json().searchId + '/stream';
  for (const url of ['/api/inventory', '/api/inventory/1/history', '/api/collection/runs',
    '/api/collection/summary', '/api/collection/quality', '/api/saved-searches', '/api/inventory/1/valuation', stream]) {
    const denied = await alice.app.inject({ url, headers: bobHeaders });
    assert.equal(denied.statusCode, 401);
    assert.doesNotMatch(denied.body, /alice-private|aaaaaa/);
    assert.equal((await alice.app.inject({ url })).statusCode, 401);
  }
  assert.equal((await alice.app.inject({ ...search, headers: bobHeaders })).statusCode, 401);
  assert.equal((await bob.app.inject({ url: stream, headers: bobHeaders })).statusCode, 404);
  const url = '/api/collection/runs';
  assert.equal((await alice.app.inject({ url, headers })).json().runs[0].id, 'alice-private');
  assert.deepEqual((await bob.app.inject({ url, headers: bobHeaders })).json().runs, []);
  assert.equal((await alice.app.inject({ url: stream, headers })).statusCode, 200);
});

test('stream replay requires the matching browser cookie and keeps the authoritative snapshot', async t => {
  const { app } = fixture(t);
  const post = () => app.inject({ ...search, headers: browser });
  const started = await post();
  const other = await post();
  assert.equal(started.statusCode, 202);
  const url = '/api/search/' + started.json().searchId + '/stream';
  const value = String(started.headers['set-cookie']);
  assert.ok(value.includes('Path=' + url));
  assert.match(value, /HttpOnly; SameSite=Strict/);
  assert.equal((await app.inject({ url })).statusCode, 404);
  assert.equal((await app.inject({ url, headers: browser })).statusCode, 404);
  const read = (cookie: string) => app.inject({ url, headers: { ...browser, cookie: cookie.split(';')[0]! } });
  assert.equal((await read(String(other.headers['set-cookie']))).statusCode, 404);
  const replay = await read(value);
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.headers['cache-control'], 'no-store');
  assert.match(replay.body, /results\.snapshot/);
  assert.match(replay.body, /search\.completed/);
});

test('bound search bodies and clamp fan-out inputs before the engine starts', async t => {
  const { app } = fixture(t);
  const post = (payload: object) => app.inject({ ...search, payload });
  for (const payload of [[], { q: 'a'.repeat(301) }, { mode: 'bogus' }, { excludeTerms: [1] },
    { conditionGroups: ['constructor'] }, { includeProviders: Array(257).fill('s') }, { memoryTypes: 'DDR5' }]) {
    assert.equal((await post(payload)).statusCode, 400);
  }
  assert.equal((await post({ q: 'a'.repeat(32 * 1024) })).statusCode, 413);
  const started = await post({ budgetMs: 90_000, limit: 5000, perProviderLimit: 600, maxProviders: 1 });
  assert.equal(started.statusCode, 202);
  const replay = await app.inject({ url: '/api/search/' + started.json().searchId + '/stream' });
  const first = JSON.parse(replay.body.split('\n')[0]!.slice('data:'.length));
  assert.equal(first.query.budgetMs, 60_000);
  assert.equal(first.query.limit, 2000);
  assert.equal(first.query.perProviderLimit, 500);
});

test('rolling request and search budgets reset without timers or per-IP allocations', async t => {
  let now = 0;
  const app = localServer({ now: () => now });
  t.after(() => app.close());
  app.post('/api/search', async () => 'ok');
  app.get('/api/health', async () => 'ok');
  for (let i = 0; i < 12; i++) assert.equal((await app.inject(search)).statusCode, 200);
  assert.equal((await app.inject(search)).statusCode, 429);
  for (let i = 13; i < 600; i++) assert.equal((await app.inject('/api/health')).statusCode, 200);
  now = 59_999;
  const denied = await app.inject('/api/health');
  assert.equal(denied.statusCode, 429);
  assert.equal(denied.headers['retry-after'], '1');
  now = 60_000;
  assert.equal((await app.inject(search)).statusCode, 200);
});

test('active searches are bounded, then cancelled and recorded before shutdown closes the ledger', async () => {
  const app = localServer();
  const ledger = new Ledger(':memory:', new Set());
  let cancelled = 0, stored = 0;
  app.addHook('onClose', async () => {
    stored = ledger.recentRuns().length;
    ledger.close();
  });
  registerSearch(app, ledger, 'live', () => assert.fail('write'), ({ signal }) =>
    new Promise((_, reject) => signal!.addEventListener('abort', () => { cancelled++; reject(new Error('cancelled')); })));
  try {
    for (let i = 0; i < 4; i++) assert.equal((await app.inject(search)).statusCode, 202);
    assert.equal((await app.inject(search)).statusCode, 429);
  } finally {
    await app.close();
  }
  assert.equal(cancelled, 4);
  assert.equal(stored, 4);
});

test('browser search and SSE replay work over a real loopback HTTP socket', async t => {
  const { app } = fixture(t);
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const signal = AbortSignal.timeout(5000);
  const start = await fetch(origin + search.url, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(search.payload), signal,
  });
  assert.equal(start.status, 202);
  const { searchId } = await start.json() as { searchId: string };
  const cookie = start.headers.get('set-cookie')!.split(';')[0]!;
  const response = await fetch(origin + '/api/search/' + searchId + '/stream', {
    headers: { origin, cookie }, signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /text\/event-stream/);
  const frames = (await response.text()).trim().split('\n\n').map(s => JSON.parse(s.slice(6)));
  assert.equal(frames[0].searchId, searchId);
  assert.equal(frames.at(-2).type, 'results.snapshot');
  assert.equal(frames.at(-1).type, 'search.completed');
});
