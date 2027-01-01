import test from 'node:test';
import assert from 'node:assert/strict';
import { createUKLookup, parseUKResults, UKLookupError } from '../src/lib/uk-lookup.js';

const now = Date.parse('2026-03-01T12:00:00.000Z');
const live = { ok: true, mode: 'live' };
const offer = {
  price: 129.99, currency: 'GBP', current: true, inStock: true, retailer: 'Example shop',
  checkedAt: '2026-03-01T11:59:00.000Z', buyUrl: 'https://www.awin1.com/example?q=a%2Fb&tag=test+fixture',
};
const product = { name: 'Example part', url: 'https://vantaspec.com/products/example-part', cheapest: offer };
const data = { products: [product], attribution: 'Example attribution' };
const signal = new AbortController().signal;

test('retains original attribution, checked time and affiliate link without inventory fields', () => {
  const result = parseUKResults(data, now);
  assert.deepEqual(result, {
    attribution: data.attribution, skipped: 0,
    offers: [{ url: product.url, name: product.name, checkedAt: offer.checkedAt, retailer: offer.retailer,
      buyUrl: offer.buyUrl, price: offer.price }],
  });
  assert.equal(parseUKResults({ products: [], attribution: { text: 'Credit' } }, now).attribution, 'Credit');
  assert.deepEqual(parseUKResults({ products: [] }, now).offers, []);
  assert.throws(() => parseUKResults({ items: [] }, now), UKLookupError);
  assert.throws(() => parseUKResults({ products: Array(6).fill(product) }, now), UKLookupError);
});

test('rejects unknown, stale, duplicated or unsafe offers without discarding a good match', () => {
  for (const change of [
    { price: -1 }, { price: 0 }, { price: 1.234 }, { price: Infinity }, { price: '129.99' },
    { current: false }, { current: undefined }, { inStock: 'true' }, { inStock: false }, { currency: 'USD' },
    { checkedAt: 'invalid' }, { checkedAt: '2026-02-29T10:00:00Z' }, { checkedAt: '2026-03-01T11:59:00' },
    { checkedAt: '2026-02-01T00:00:00Z' }, { checkedAt: '2026-03-02T00:00:00Z' },
    { buyUrl: 'http://www.awin1.com/test' }, { buyUrl: 'https://www.awin1.com.fake.invalid/' },
    { buyUrl: 'javascript:alert(1)' }, { buyUrl: 'https://user@www.awin1.com/' },
    { buyUrl: 'https://www.awin1.com:8080/' }, { buyUrl: '//example.invalid' },
  ]) {
    const result = parseUKResults({ products: [{ ...product, cheapest: { ...offer, ...change } }] }, now);
    assert.equal(result.skipped, 1, JSON.stringify(change));
  }
  const result = parseUKResults({ products: [null, product, product, { ...product, cheapest: null },
    { ...product, url: 'https://malicious.invalid/products/offer' }] }, now);
  assert.equal(result.offers.length, 1);
  assert.equal(result.skipped, 4);
});

test('no traffic before consent and a valid term, no external traffic without live mode', async () => {
  const requested: string[] = [];
  for (const state of [{ mode: 'fixtures', ok: true }, { ok: true }, { mode: 'live', ok: false }]) {
    const lookup = createUKLookup(async url => {
      requested.push(String(url));
      return Response.json(state);
    });
    await assert.rejects(lookup('example', false, signal), UKLookupError);
    await assert.rejects(lookup(' x ', true, signal), UKLookupError);
    await assert.rejects(lookup('x'.repeat(101), true, signal), UKLookupError);
    await assert.rejects(lookup('example', true, signal), /live mode/);
  }
  assert.deepEqual(requested, Array(3).fill('/api/health'));
});

test('one credential-free bounded GET, fixed destination, no local query and no retry', async () => {
  let external = 0;
  const lookup = createUKLookup(async (url, options) => {
    if (url === '/api/health') return Response.json(live);
    external++;
    assert.equal(url, 'https://vantaspec.com/api/v1/public/products?q=DDR5+%26limit%3D50&limit=5');
    assert.deepEqual(options, { method: 'GET', signal, cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', credentials: 'omit', mode: 'cors' });
    return Response.json(data);
  }, () => now);
  assert.deepEqual(await lookup(' DDR5 &limit=50 ', true, signal), parseUKResults(data, now));
  await assert.rejects(lookup('DDR5', true, signal), /wait/);
  assert.equal(external, 1);
});

test('rechecks cancellation between health and provider, never follows a redirect', async () => {
  const abort = new AbortController();
  let calls = 0;
  const lookup = createUKLookup(async (_url, options) => {
    calls++;
    assert.equal(options?.redirect, 'error');
    abort.abort();
    return Response.json(live);
  });
  await assert.rejects(lookup('DDR5', true, abort.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('honours Retry-After across calls with a minimum one-minute cooldown', async () => {
  let t = now;
  let external = 0;
  const lookup = createUKLookup(async url => {
    if (url === '/api/health') return Response.json(live);
    if (++external === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    return Response.json(data);
  }, () => t);
  await assert.rejects(lookup('DDR5', true, signal), /rate limit/);
  t += 90_000;
  await assert.rejects(lookup('DDR5', true, signal), /wait 30 seconds/);
  t += 30_000;
  assert.equal((await lookup('DDR5', true, signal)).offers.length, 1);
  assert.equal(external, 2);
});

test('rejects error pages, malformed responses and oversize data without reporting an empty search', async () => {
  for (const response of [new Response('no', { status: 403 }), new Response('<html>'), Response.json({}),
    Response.json({ ...data, padding: 'a'.repeat(128 * 1024) })]) {
    const lookup = createUKLookup(async url => url === '/api/health' ? Response.json(live) : response);
    await assert.rejects(lookup('DDR5', true, signal), UKLookupError);
  }
});
