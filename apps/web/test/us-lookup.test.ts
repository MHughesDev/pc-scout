import assert from 'node:assert/strict';
import test from 'node:test';
import { createUSLookup, USLookupError } from '../src/lib/us-lookup.js';

const now = Date.parse('2026-01-20T12:00:00.000Z');
const signal = new AbortController().signal;
const live = { ok: true, mode: 'live' };
const row = {
  id: 'synthetic', category: 'memory', name: 'Example DDR5 2×16GB',
  url: 'https://cheapsetup.com/model/memory/example--123?utm_source=mcp',
  collected_at: new Date(now - 5000).toISOString(), store: 'Demo shop', store_slug: 'demo',
  available: true, price: 123.45, price_hidden: false,
};
const search = (items: unknown[]) => ({ total: 20, returned: items.length, items });
const response = (value: unknown) => Response.json({
  jsonrpc: '2.0', id: 1, result: { resultType: 'complete', structuredContent: value, content: ['ignored'] },
});

test('CheapSetup makes no requests without consent or valid inputs and no external calls in fixture mode', async () => {
  const calls: string[] = [];
  const client = createUSLookup(async url => {
    calls.push(String(url));
    return Response.json({ ok: true, mode: 'fixtures' });
  });
  for (const query of [' ', 'x', 'x'.repeat(101), 'https://example.invalid/', 'secret=example']) {
    await assert.rejects(client.search(query, '', true, signal), USLookupError);
  }
  await assert.rejects(client.search('SSD', 'phones', true, signal), USLookupError);
  await assert.rejects(client.search('SSD', '', false, signal), USLookupError);
  assert.equal(calls.length, 0);
  await assert.rejects(client.search('SSD', '', true, signal), /live mode/);
  assert.deepEqual(calls, ['/api/health']);
});

test('direct search and explicit model lookup omit credentials, preserve variants and suppress publisher-only prices', async () => {
  const outbound: string[] = [];
  let time = now;
  const client = createUSLookup(async (url, options) => {
    if (url === '/api/health') {
      assert.equal(options?.body, undefined);
      return Response.json(live);
    }
    assert.equal(url, 'https://cheapsetup.com/api/mcp');
    assert.equal(options?.method, 'POST');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.referrerPolicy, 'no-referrer');
    const headers = new Headers(options?.headers);
    const rpc = JSON.parse(String(options?.body));
    assert.equal(headers.get('Mcp-Method'), 'tools/call');
    assert.equal(headers.get('Mcp-Name'), rpc.params.name);
    assert.equal(headers.get('MCP-Protocol-Version'), rpc.params._meta['io.modelcontextprotocol/protocolVersion']);
    outbound.push(rpc.params.name);
    if (rpc.params.name === 'search_products') {
      assert.deepEqual(rpc.params.arguments, { query: 'DDR5 2x16', category: 'memory', limit: 10 });
      return response(search([row]));
    }
    assert.deepEqual(rpc.params.arguments, { id: row.id });
    return response({ ...row, id: 'representative', offers: [
      { ...row, title: 'Example DDR5 CL30', seller: 'Demo', price: 126.99 },
      { ...row, title: 'Example DDR5 CL38', seller: null, price: 127.99 },
      { ...row, title: 'Unavailable', available: false },
      ...['Amazon', 'Best Buy', 'eBay', 'Walmart'].map(store => ({ ...row, store, title: 'Page only', price: 777.77 })),
      { ...row, title: 'Other restricted', price_hidden: true, price: 777.77 },
    ], price_history: { lowest_price_90d: 999.99 } });
  }, () => time);
  const results = await client.search(' DDR5 2x16 ', 'memory', true, signal);
  const first = results.products[0]!;
  assert.equal(first.url, row.url);
  assert.equal(first.price, row.price);
  assert.equal(first.checkedAt, row.collected_at);
  assert.deepEqual(outbound, ['search_products']);
  await assert.rejects(client.details(first, false, signal), /Confirm/);
  await assert.rejects(client.details(first, true, signal), /wait/);
  time += 1500;
  const details = await client.details(first, true, signal);
  assert.deepEqual(outbound, ['search_products', 'get_product']);
  assert.equal(details.model, true);
  assert.equal(details.offers.length, 7);
  assert.equal(details.offers[0]!.seller, 'Demo');
  assert.equal(details.offers[1]!.name, 'Example DDR5 CL38');
  assert.equal(details.offers.filter(item => item.price !== undefined).length, 2);
  assert.doesNotMatch(JSON.stringify(details), /777\.77|999\.99|price_history|Unavailable/);
});

test('reject stale, foreign, unavailable, duplicated and malformed search evidence without following links', async () => {
  for (const patch of [
    { price: 0 }, { price: '1' }, { price: 0.001 }, { currency: 'EUR' }, { price_hidden: null },
    { available: false }, { category: 'cpus' }, { collected_at: '2026-01-18T00:00:00Z' },
    { collected_at: '2026-01-20T12:05:01Z' }, { collected_at: '2026-01-20' }, { url: 'javascript:void(0)' },
    { url: 'https://cheapsetup.com@evil.invalid/model/memory/example' }, { url: row.url + '&next=offsite' },
  ]) {
    const client = createUSLookup(async url => url === '/api/health' ? Response.json(live)
      : response(search([{ ...row, ...patch, id: 'bad' }, row, row])), () => now);
    const result = await client.search('DDR5', 'memory', true, signal);
    assert.deepEqual(result.products.map(p => p.id), [row.id]);
  }
});

test('store drilldown refuses a different comparison page or a different individual product', async () => {
  const individual = { ...row, url: 'https://cheapsetup.com/product/test?utm_source=mcp' };
  for (const wrong of [{ ...individual, id: 'another' }, row, { ...individual, category: 'cpus' }]) {
    let time = now;
    const client = createUSLookup(async url => url === '/api/health' ? Response.json(live)
      : response(time === now ? search([individual]) : { ...wrong, offers: [] }), () => time);
    const { products } = await client.search('DDR5', '', true, signal);
    time += 2000;
    await assert.rejects(client.details(products[0]!, true, signal), USLookupError);
  }
});

test('rate limit pauses further lookups, cancellation before provider prevents transmission', async () => {
  let time = now, calls = 0;
  const client = createUSLookup(async url => {
    if (url === '/api/health') return Response.json(live);
    if (++calls === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    return response(search([row]));
  }, () => time);
  await assert.rejects(client.search('DDR5', '', true, signal), /rate limit/);
  time += 90000;
  await assert.rejects(client.search('DDR5', '', true, signal), /wait 30 seconds/);
  assert.equal(calls, 1);
  time += 30000;
  assert.equal((await client.search('DDR5', '', true, signal)).returned, 1);
  const controller = new AbortController();
  const cancelled = createUSLookup(async url => {
    assert.equal(url, '/api/health');
    controller.abort();
    return Response.json(live);
  });
  await assert.rejects(cancelled.search('DDR5', '', true, controller.signal), { name: 'AbortError' });
});

test('malformed, oversized, unsupported or mismatched replies cannot become empty or verified prices', async () => {
  for (const bad of [
    new Response('<html>'), new Response(null, { status: 403 }), response({ pad: 'x'.repeat(512 * 1024) }),
    response(search(Array(11).fill(row))), response({ ...search([row]), returned: 0 }),
    Response.json({ jsonrpc: '2.0', id: 2, result: { resultType: 'complete', structuredContent: search([row]) } }),
    Response.json({ jsonrpc: '2.0', id: 1, error: { message: 'private' } }),
  ]) {
    const client = createUSLookup(async url => url === '/api/health' ? Response.json(live) : bad);
    await assert.rejects(client.search('DDR5', '', true, signal), /did not return a supported response/);
  }
});
