import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { localServer } from '../src/access.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import { registerSavedSearches } from '../src/saved/routes.js';
import { registerSearch } from '../src/search-routes.js';
import { registerSources } from '../src/sources.js';

const generate = () => randomBytes(24).toString('hex');
const basic = (token: string) => 'Basic ' + Buffer.from('scout:' + token).toString('base64');
const browser = { host: 'localhost:5173', origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' };

// Never pass a response or secret as an assertion argument. Even a failed CI job stays redacted.
function clean(output: unknown, ...values: string[]) {
  const text = JSON.stringify(output);
  for (const value of values) assert.ok(!text.includes(value), 'Private marker appeared in output');
}

test('private route registrations reject missing and retired credentials and foreign origins', async t => {
  const token = generate(), retired = generate(), query = generate().slice(0, 15);
  const app = localServer({ token });
  const ledger = new Ledger(':memory:', new Set());
  t.after(async () => { await app.close(); ledger.close(); });
  const routes = new Map<string, { method: HTTPMethods; url: string }>();
  app.addHook('onRoute', ({ method, url }) => {
    for (const verb of [method].flat()) {
      routes.set(verb + ' ' + url, { method: verb, url: url.replace(/:\w+/g, '1') });
    }
  });
  registerInventory(app, ledger, null);
  registerSavedSearches(app, ledger.saved, false, undefined, ledger.alerts);
  registerSources(app, ledger, 'fixtures');
  registerSearch(app, ledger, 'fixtures', () => assert.fail('unexpected write'));
  await app.ready();
  const headers = { ...browser, authorization: 'Bearer ' + token, 'x-pc-scout': 'local' };
  const saved = await app.inject({ method: 'POST', url: '/api/saved-searches', headers, payload: {
    name: 'private test', intervalMinutes: 60, enabled: false,
    query: { mode: 'part', category: 'memory', q: query, includeProviders: ['ebay-us'] },
  } });
  assert.equal(saved.statusCode, 201);
  assert.ok(saved.body.includes(query));
  assert.ok(routes.size >= 25);
  for (const route of routes.values()) {
    for (const [attempt, status] of [
      [{ ...browser, 'x-pc-scout': 'local' }, 401],
      [{ ...headers, authorization: basic(retired) }, 401],
      [{ ...headers, origin: 'http://localhost:5174' }, 403],
    ] as const) {
      const result = await app.inject({ ...route, headers: attempt });
      assert.equal(result.statusCode, status, route.method + ' ' + route.url);
      assert.equal(result.headers['cache-control'], 'no-store');
      clean([result.body, result.headers], token, retired, query, basic(retired));
    }
  }
  for (const url of ['/api/collection/health', '/api/collection/summary', '/api/collection/quality',
    '/api/collection/runs', '/api/providers', '/api/source-status']) {
    const result = await app.inject({ url, headers: { ...headers, authorization: basic(token) } });
    assert.equal(result.statusCode, 200);
    clean([result.body, result.headers], query, token, basic(token));
  }
  assert.equal(ledger.saved.list().total, 1);
  t.diagnostic(routes.size + ' method/path registrations, ' + 3 * routes.size + ' rejected requests');
});

test('interrupted browser stream and stale token cannot resume a private search after rotation', async t => {
  const previous = generate(), token = generate(), query = generate();
  const app = localServer({ token: previous });
  const ledger = new Ledger(':memory:', new Set());
  const rotated = localServer({ token });
  t.after(async () => { await app.close(); await rotated.close(); ledger.close(); });
  let cancelled = false;
  registerSearch(app, ledger, 'fixtures', () => assert.fail('write'), options =>
    new Promise((_, reject) => {
      options.onEvent!({ type: 'search.started', searchId: options.searchId!, query: options.query,
        mode: 'fixtures', providers: [], startedAt: new Date().toISOString() });
      options.signal!.addEventListener('abort', () => { cancelled = true; reject(Error('cancelled')); });
    }));
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const headers = { origin, host: new URL(origin).host, authorization: 'Bearer ' + previous };
  const started = await app.inject({ method: 'POST', url: '/api/search', headers, payload: { q: query } });
  assert.equal(started.statusCode, 202);
  const url = '/api/search/' + started.json().searchId + '/stream';
  const cookie = String(started.headers['set-cookie']).split(';')[0]!;
  assert.equal((await app.inject({ url, headers })).statusCode, 404);
  await new Promise<void>((resolve, reject) => {
    get(origin + url, { headers: { ...headers, cookie }, signal: AbortSignal.timeout(10000) }, response => {
      response.once('data', data => {
        response.destroy();
        if (response.statusCode !== 200 || !String(data).includes(query)) return reject(Error('No private frame'));
        resolve();
      });
    }).once('error', reject);
  });
  await app.close();
  assert.ok(cancelled);
  registerSearch(rotated, ledger, 'fixtures', () => assert.fail('write'));
  registerInventory(rotated, ledger, null);
  for (const [authorization, status] of [[headers.authorization, 401], [basic(previous), 401], [basic(token), 404]] as const) {
    const response = await rotated.inject({ url, headers: { ...headers, cookie, authorization } });
    assert.equal(response.statusCode, status);
    clean(response.body, previous, token, query, cookie);
  }
  const valid = await rotated.inject({ url: '/api/inventory', headers: { ...headers, authorization: basic(token) } });
  assert.equal(valid.statusCode, 200);
});

test('snapshot summaries omit terms while a private restore retains saved filters', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scout-boundary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'db'), copy = join(dir, 'backup'), restored = join(dir, 'restore');
  const query = generate().slice(0, 15);
  const ledger = new Ledger(file, new Set());
  try {
    ledger.saved.save({ name: 'private test', intervalMinutes: 60, enabled: false,
      query: { mode: 'part', category: 'memory', q: query, includeProviders: ['ebay-us'] } });
  } finally { ledger.close(); }
  const report = backupInventory(file, copy);
  clean(report, dir, query);
  assert.equal(report.counts.saved_searches, 1);
  assert.deepEqual(restoreInventory(copy, restored), report);
  if (process.platform !== 'win32') {
    for (const path of [dir, copy, restored]) assert.equal(statSync(path).mode & 0o077, 0);
  }
  const recovered = new Ledger(restored, new Set());
  try { assert.ok(recovered.saved.list().items[0]?.query.q === query); } finally { recovered.close(); }
});

function isolated(args: string[], expected: number) {
  const token = generate(), key = generate(), path = generate();
  const result = spawnSync(process.execPath, ['--import', 'tsx', ...args], {
    cwd: new URL('../', import.meta.url), timeout: 30000, encoding: 'utf8',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PC_SCOUT_MODE: 'fixtures',
      PC_SCOUT_DB: path, PC_SCOUT_ACCESS_TOKEN: token, EBAY_CLIENT_SECRET: key },
  });
  assert.equal(result.status, expected);
  clean([result.stderr, result.stdout], token, key, path, basic(token));
  return result.stdout;
}

test('offline configuration and refusal reports leave environment values private', () => {
  assert.ok(JSON.parse(isolated(['src/doctor.ts', '--json'], 0)).rows.length > 0);
  assert.ok(JSON.parse(isolated(['src/saved/collect-cli.ts'], 2)).error === 'invalid_arguments');
  assert.ok(JSON.parse(isolated(['src/market-trial-cli.ts'], 2)).requests === 0);
});

test('unexpected handler errors, unknown routes and invalid URL diagnostics omit private context', () => {
  const output = isolated(['--input-type=module', '--eval', `
    import { localServer } from './src/access.ts';
    const token = process.env.PC_SCOUT_ACCESS_TOKEN;
    const app = localServer({ token, logLevel: 'info' });
    app.get('/api/example/:id', async () => { throw Error(process.env.EBAY_CLIENT_SECRET); });
    const statuses = [];
    for (const url of ['/api/example/1', '/api/missing?q=' + process.env.PC_SCOUT_DB,
      '/api/example/' + token + '%', '/api/example/' + token.repeat(3)]) {
      const response = await app.inject({ url, headers: { authorization: 'Bearer ' + token } });
      console.log(JSON.stringify([response.body, response.headers]));
      statuses.push(response.statusCode);
      if (response.headers['cache-control'] !== 'no-store') console.log('cacheable');
    }
    await app.close();
    console.log(statuses.join(','));
  `], 0);
  assert.ok(output.includes('500,404,400,414'));
  assert.ok(!output.includes('cacheable'));
});
