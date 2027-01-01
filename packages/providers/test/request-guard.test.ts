import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ebayMarket } from '../src/catalog/ebay.js';
import { providerFetch } from '../src/runtime/http.js';
import { startProviderQuality } from '../src/runtime/quality.js';
import { RequestDenied, withRequestGuard } from '../src/runtime/request-guard.js';

const options = { providerId: 'guard-test', rps: 10 };
const deny = () => { throw new Error('private database error'); };

test('concurrent guards stay isolated and scheduled results cannot be served from interactive cache', async (t) => {
  const redirects: (string | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    redirects.push(init.redirect);
    return new Response(String(redirects.length));
  });
  const read = () => providerFetch('https://guard-cache.invalid/items', options).then(r => r.text);
  assert.equal(await read(), '1');
  let grants = 0;
  const [fresh, , cached] = await Promise.all([
    withRequestGuard(() => { grants++; }, read),
    assert.rejects(withRequestGuard(deny, read), { message: 'Scheduled request denied' }),
    read(),
  ]);
  assert.equal(grants, 1);
  assert.equal(fresh, '2');
  assert.equal(cached, '1');
  assert.deepEqual(redirects, [undefined, 'manual']);
});

test('robots and listing have separate reservations and a denied policy check never fails open', async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(new URL(url).pathname);
    return new Response('User-agent: *');
  });
  const quality = startProviderQuality();
  const read = () => providerFetch('https://guard-robots.invalid/list', { ...options, checkRobots: true });
  let attempts = 0;
  const reserve = () => { if (++attempts !== 2) deny(); };
  await quality.run(async () => {
    await assert.rejects(withRequestGuard(reserve, read), RequestDenied);
    assert.equal(attempts, 1);
    await assert.rejects(withRequestGuard(reserve, read), RequestDenied);
  });
  assert.equal(attempts, 3);
  assert.deepEqual(paths, ['/robots.txt']);
  assert.equal(quality.snapshot().requests, 1);
});

test('a retry needs another reservation and quota denial does not retry again', async (t) => {
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    sent++;
    return new Response(null, { status: 500 });
  });
  let attempts = 0;
  await assert.rejects(withRequestGuard(() => { if (++attempts > 1) deny(); },
    () => providerFetch('https://guard-retry.invalid/list', options)), RequestDenied);
  assert.equal(attempts, 2);
  assert.equal(sent, 1);
});

test('robots and listing responses can defer retries without holding the worker lease', async (t) => {
  const delays: number[] = [];
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    sent++;
    const robots = url.endsWith('/robots.txt');
    return new Response(null, {
      status: robots ? 503 : 429, headers: { 'Retry-After': robots ? '180' : '2' },
    });
  });
  for (const checkRobots of [true, false]) {
    await assert.rejects(withRequestGuard(() => {}, () =>
      providerFetch('https://guard-limit.invalid/items', { ...options, checkRobots }), ms => delays.push(ms)));
  }
  assert.deepEqual(delays, [180000, 2000]);
  assert.equal(sent, 2);
});

test('OAuth and each page share a budget and a blocked follow-up page preserves the first', async (t) => {
  const env = { PC_SCOUT_MODE: 'live', EBAY_CLIENT_ID: 'unit', EBAY_CLIENT_SECRET: 'offline' };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname } = new URL(url);
    paths.push(pathname);
    if (pathname.endsWith('/token')) return Response.json({ access_token: 'offline', expires_in: 1200 });
    return Response.json({
      total: 300, itemSummaries: [{
        itemId: 'a', title: 'DDR5 32GB', itemWebUrl: 'https://merchant.example.org/part/a',
        price: { value: '100', currency: 'USD' },
      }],
    });
  });
  const source = ebayMarket('guard-ebay', 'Mock', 'US');
  let attempts = 0;
  const result = await withRequestGuard(() => { if (++attempts > 2) deny(); }, () => source.search({
    signal: new AbortController().signal, budgetMs: 5000, limit: 300, now: Date.now, log: () => {},
    query: { mode: 'part', category: 'memory', q: 'DDR5' },
  }));
  assert.deepEqual(paths, ['/identity/v1/oauth2/token', '/buy/browse/v1/item_summary/search']);
  assert.equal(attempts, 3);
  assert.equal(result.listings.length, 1);
  assert.equal(result.truncated, true);
});
