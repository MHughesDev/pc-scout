import assert from 'node:assert/strict';
import test from 'node:test';
import type { SearchContext } from '@pc-scout/core';
import { bidProwlPage } from '../src/transports/bidprowl.js';
import { globalCache } from '../src/runtime/cache.js';
import { startProviderQuality } from '../src/runtime/quality.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';
import { withRequestGuard } from '../src/runtime/request-guard.js';

const ctx: SearchContext = {
  query: { mode: 'pc', q: '  PowerEdge  ', postalCode: 'never send', priceMax: 123 },
  now: Date.now, signal: new AbortController().signal, log() {}, limit: 120, budgetMs: 10000,
};

const result = (data: unknown) => ({
  jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
});

test('one bounded, uncached, read-only BidProwl request accepts JSON and SSE, including progress', async t => {
  t.mock.method(globalCache, 'get', () => 'User-agent: *\nAllow: /');
  t.mock.method(bucketFor('bidprowl.com', 1), 'acquire', async () => {});
  const page = result({ page: 1, total: 7, listings: [{ title: 'Test laptop' }] });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, 'https://bidprowl.com/api/v1/mcp');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, calls === 1 ? 'manual' : 'error');
    const hdr = new Headers(init.headers);
    assert.equal(hdr.has('authorization'), false);
    assert.equal(hdr.get('Mcp-Name'), 'search_listings');
    const body = JSON.parse(String(init.body));
    assert.equal(body.method, 'tools/call');
    assert.equal(hdr.get('Mcp-Method'), body.method);
    assert.equal(hdr.get('MCP-Protocol-Version'), body.params._meta['io.modelcontextprotocol/protocolVersion']);
    assert.equal(body.params.name, 'search_listings');
    assert.deepEqual(body.params.arguments, { query: 'PowerEdge', category: 'electronics', page: 1, limit: calls === 1 ? 50 : 4 });
    assert.doesNotMatch(String(init.body), /never send|priceMax/);
    if (calls === 1) return Response.json(page);
    const frames = [': ping', 'data: {"jsonrpc":"2.0","method":"notifications/progress"}',
      'event: message\r\ndata: ' + JSON.stringify(page)];
    return new Response(frames.join('\r\n\r\n'), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  });
  const meter = startProviderQuality();
  let reserved = 0, partial = 0;
  const progress: SearchContext['progress'] = update => { if (update.phase === 'partial') partial++; };
  const one = await meter.run(() => withRequestGuard(() => reserved++, () => bidProwlPage({ ...ctx, progress })));
  assert.deepEqual(one, [{ title: 'Test laptop' }]);
  assert.deepEqual(await meter.run(() => bidProwlPage({ ...ctx, limit: 4, progress })), one);
  assert.equal(calls, 2);
  assert.equal(reserved, 1);
  assert.equal(partial, 2);
  assert.equal(meter.snapshot().requests, 2);
  assert.equal(meter.snapshot().cacheHits, 0);
});

test('BidProwl rejects blank or unsafe queries before a request and fails closed on RPC and page drift', async t => {
  t.mock.method(globalCache, 'get', () => 'User-agent: *\nAllow: /');
  t.mock.method(bucketFor('bidprowl.com', 1), 'acquire', async () => {});
  const empty = result({ page: 1, total: 0, listings: [] });
  let reply: unknown = empty;
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  for (const q of [undefined, '', ' ', '*', 'Bearer password', 'http://example.invalid/secret', 'x'.repeat(101)]) {
    await assert.rejects(bidProwlPage({ ...ctx, query: { mode: 'pc', q } }), /hardware keyword/);
  }
  assert.equal(mock.mock.callCount(), 0);
  assert.deepEqual(await bidProwlPage(ctx), []);
  for (reply of [{ ...empty, id: 2 }, { ...empty, error: 'secret' }, { ...empty, result: { isError: true } },
    { ...empty, result: { content: [{ type: 'text', text: 'secret' }] } }, result({ page: 2, listings: [], total: 0 }),
    result({ page: 1, total: 1, listings: [{}, {}] }), result({ page: 1, total: 2, listings: [{}, {}] })]) {
    await assert.rejects(bidProwlPage({ ...ctx, limit: 1 }), /^(Error: )?(Invalid BidProwl|BidProwl search failed)/);
  }
  assert.equal(mock.mock.callCount(), 8);
});

test('BidProwl transport checks the exact MCP path before any POST and fails closed on missing policy', async t => {
  t.mock.method(bucketFor('bidprowl.com', 1), 'acquire', async () => {});
  t.mock.method(globalCache, 'get', () => undefined);
  const requests: string[] = [];
  let policy = new Response('User-agent: *\nAllow: /api/v1/openapi.json\nDisallow: /api/');
  t.mock.method(globalThis, 'fetch', async (url: string) => { requests.push(url); return policy; });
  await assert.rejects(bidProwlPage(ctx), /disallowed by robots/);
  policy = new Response(null, { status: 404 });
  await assert.rejects(bidProwlPage(ctx), /disallowed by robots/);
  assert.deepEqual(requests, Array(2).fill('https://bidprowl.com/robots.txt'));
});
