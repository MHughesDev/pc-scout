import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ebayMarket } from '../src/catalog/ebay.js';
import { providerFetch } from '../src/runtime/http.js';
import { startProviderQuality } from '../src/runtime/quality.js';
import { transportFetch, RequestDenied, withRequestGuard } from '../src/runtime/request-guard.js';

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
  assert.deepEqual(redirects, ['error', 'manual']);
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
  const env = { PC_SCOUT_MODE: 'live', PC_SCOUT_EBAY_BROWSE_APPROVAL: 'free-production-comparison-and-history:US:2099-01-01T00:00:00Z', EBAY_CLIENT_ID: 'unit', EBAY_CLIENT_SECRET: 'offline' };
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

test('interactive and scheduled feeds stop at unavailable, malformed, delayed and disallowing policies', async t => {
  const blocked = [
    () => new Response(null, { status: 301, headers: { Location: '/elsewhere' } }),
    () => new Response(null, { status: 403 }),
    () => new Response(null, { status: 503 }),
    () => { throw new Error('offline'); },
    () => new Response('<html>request refused</html>'),
    () => new Response('User-agent: *\nCrawl-delay: 2'),
    () => new Response('User-agent: PCScoutBot\nUser-agent: Other\nDisallow: /feeds/*?q=*'),
    () => new Response('User-agent: *\nDisallow: /%66eeds'),
    () => new Response('User-agent: *\n' + '#'.repeat(512 * 1024)),
  ];
  const calls: { url: string; redirect?: RequestRedirect }[] = [];
  let response: () => Response;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, redirect: init.redirect });
    return response();
  });
  let reservations = 0;
  for (const guarded of [false, true]) {
    for (const [i, policy] of blocked.entries()) {
      response = policy;
      const origin = 'https://guard-' + Number(guarded) + '-' + i + '.invalid';
      const read = () => providerFetch(origin + '/feeds/list?q=DDR5', { ...options, checkRobots: true });
      const before = calls.length;
      await assert.rejects(guarded ? withRequestGuard(() => { reservations++; }, read) : read());
      assert.deepEqual(calls.slice(before), [{ url: origin + '/robots.txt', redirect: guarded ? 'manual' : 'error' }]);
    }
  }
  assert.equal(reservations, blocked.length);
});

test('absent feed policies permit a bounded request, while redirects never leave the approved URL', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname === '/robots.txt') return new Response(null, { status: Number(u.hostname.split('.')[0]) });
    if (init.redirect !== 'error') throw new Error('Automatic redirect allowed');
    return new Response(null, { status: 302, headers: { Location: 'https://other.invalid/' } });
  });
  for (const code of [404, 410]) {
    const origin = 'https://' + code + '.invalid';
    await assert.rejects(providerFetch(origin + '/feed', { ...options, checkRobots: true }), /http 302/);
    assert.deepEqual(calls.splice(0), [origin + '/robots.txt', origin + '/feed']);
  }
});

test('warm policies recheck each path without marking fresh feed or retail bodies as cached', async t => {
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    sent++;
    return new Response(url.endsWith('robots.txt') ? 'User-agent: *\nDisallow: /blocked' : 'fresh');
  });
  for (const strictOrigin of [false, true]) {
    const base = 'https://warm-policy-' + Number(strictOrigin) + '.invalid/';
    const opts = { ...options, strictOrigin, checkRobots: true };
    const meter = startProviderQuality();
    await meter.run(async () => {
      await providerFetch(base + 'first', opts);
      await assert.rejects(providerFetch(base + 'blocked', opts), /disallowed/);
      await providerFetch(base + 'second', opts);
    });
    const q = meter.snapshot();
    assert.equal(q.requests, 3);
    assert.equal(q.cacheHits, 0);
    assert.equal(q.policyCacheHits, 2);
  }
  assert.equal(sent, 6);
});

test('a scheduled request counts one cached listing response across multiple hops, independently of policy', async t => {
  const examples: [Record<string, string>, number][] = [
    [{ Age: '0' }, 1], [{ Age: '300', 'X-Cache': 'HIT' }, 1],
    [{ 'Cache-Status': 'Edge; fwd=miss, CDN; hit; ttl=45' }, 1],
    [{ 'Cache-Status': 'Edge; hit=?1' }, 1], [{ 'Cache-Status': 'Edge; hit=?0' }, 0],
    [{ 'Cache-Status': 'Edge; fwd=uri-miss' }, 0], [{ 'CF-Cache-Status': 'STALE' }, 1],
    [{ 'X-Cache': 'Miss from cloudfront, Hit from cloudfront' }, 1],
    [{ 'X-Cache-Status': 'HIT' }, 1], [{ 'X-Cache': 'MISS' }, 0], [{}, 0],
  ];
  let headers: Record<string, string> = {};
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('/robots.txt')
    ? new Response('User-agent: *\nAllow: /', { headers: { Age: '100' } })
    : new Response('offer', { headers }));
  for (const [input, expected] of examples) {
    headers = input;
    const q = startProviderQuality();
    await q.run(() => withRequestGuard(() => {}, () => providerFetch('https://guard-edge.invalid/price',
      { ...options, rps: 100, burst: 20, checkRobots: true })));
    assert.equal(q.snapshot().cacheHits, expected, JSON.stringify(input));
  }
});

test('upstream reuse and cache restrictions cannot populate the shared response cache', async t => {
  let headers: Record<string, string> = {};
  let n = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(String(++n), { headers }));
  for (const header of [{ Age: '0' }, { 'Cache-Control': 'public, no-store' }, { 'Cache-Control': 'private' },
    { 'Cache-Control': 'no-cache' }, { 'Cache-Control': 'max-age=0' }, { Vary: '*' }]) {
    headers = header;
    const url = 'https://guard-storage.invalid/' + n;
    const read = () => providerFetch(url, { ...options, rps: 100 });
    const first = await read();
    const second = await read();
    assert.notEqual(first.text, second.text);
  }
});

test('HTTP success is per transport attempt and distinct from cache, denial or usable rows', async t => {
  const q = startProviderQuality();
  let call = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++call === 1) throw new Error('unreachable');
    return new Response(null, { status: call === 2 ? 429 : 204 });
  });
  const send = () => transportFetch('https://guard-status.invalid/', {});
  await q.run(async () => {
    assert.throws(() => withRequestGuard(deny, send), RequestDenied);
    assert.equal(q.snapshot().successfulRequests, undefined);
    await assert.rejects(send(), /unreachable/);
    assert.equal(q.snapshot().successfulRequests, 0);
    await send();
    const first = q.snapshot();
    await send();
    assert.equal(first.successfulRequests, 0);
  });
  assert.equal(q.snapshot().successfulRequests, 1);
  assert.equal(q.snapshot().requests, 3);
});

test('a pending reservation cannot send early, run after cancellation or bypass a rejected reservation', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({}); });
  const controller = new AbortController();
  const pending = Promise.withResolvers<void>();
  const send = () => transportFetch('https://guard-status.invalid/', { signal: controller.signal });
  await assert.rejects(withRequestGuard(async () => { throw new Error('blocked'); }, send), RequestDenied);
  const result = withRequestGuard(() => pending.promise, send);
  assert.equal(calls, 0);
  controller.abort();
  pending.resolve();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls, 0);
});
