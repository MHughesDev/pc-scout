import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bucketFor, defaultRegistry, defineProvider, providerFetch } from '@pc-scout/providers';
import { marketTrial } from '../src/market-trial.js';

const au = ['--provider=littlebird-au', '--category=storage', '--query=NVMe'];
const us = ['--provider=gsa-auctions', '--category=storage', '--query=NVMe', '--approved-free-access', '--run'];

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-trial-tests-'));
  const operator = join(dir, 'operator.sqlite');
  writeFileSync(operator, 'must never open this database');
  const env: Record<string, string | undefined> = {
    PC_SCOUT_MODE: 'live', PC_SCOUT_DB: operator, TMPDIR: dir, TMP: dir, TEMP: dir,
    PC_SCOUT_ARCHIVE_WITNESS: undefined, PC_SCOUT_RETAIL_ROUTES: undefined,
    PC_SCOUT_GSA_APPROVAL: 'free-us-comparison-and-history-through:2099-12-31',
    GSA_AUCTIONS_API_KEY: 'private-key', EBAY_CLIENT_ID: undefined, EBAY_CLIENT_SECRET: undefined,
  };
  const old = new Map(Object.keys(env).map(k => [k, process.env[k]]));
  const set = (k: string, v?: string) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  Object.entries(env).forEach(([k, v]) => set(k, v));
  t.after(() => {
    for (const [key, value] of old) set(key, value);
    try {
      assert.deepEqual(readdirSync(dir), ['operator.sqlite']);
      assert.equal(readFileSync(operator, 'utf8'), 'must never open this database');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const calls: string[] = [];
  const options: RequestInit[] = [];
  let answer = (_url: string): Response => { throw Error('Unexpected test request'); };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    options.push(init);
    return answer(url);
  });
  return { calls, options, respond: (fn: typeof answer) => { answer = fn; } };
}

test('market trials use a closed input set and never access providers implicitly', async t => {
  const f = fixture(t);
  for (const args of [[], ['--run'], [...au, '--query=other'], [...au, '--provider=bestbuy'],
    [...au, '--run', '--run'], [...au, '--db=operator.sqlite'], [...au, '--limit=999'],
    ['--provider=ozbargain', ...au.slice(1)], [au[0]!, '--category=wrong', au[2]!],
    ...['', 'https://private.org', 'private@gmail.com', 'Authorization key', 'a'.repeat(65)]
      .map(term => [...au.slice(0, 2), '--query=' + term, '--run'])]) {
    assert.equal((await marketTrial(args)).state, 'invalid_arguments');
  }
  assert.equal((await marketTrial(au)).state, 'ready');
  assert.equal((await marketTrial([...au, '--run'], AbortSignal.abort())).state, 'blocked');
  assert.equal((await marketTrial(us.filter(flag => flag !== '--approved-free-access'))).state, 'blocked');
  process.env.PC_SCOUT_MODE = 'fixtures';
  assert.equal((await marketTrial([...au, '--run'])).state, 'blocked');
  process.env.PC_SCOUT_MODE = 'live';
  process.env.PC_SCOUT_ARCHIVE_WITNESS = 'private';
  assert.equal((await marketTrial(us)).state, 'blocked');
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  process.env.GSA_AUCTIONS_API_KEY = 'DEMO_KEY';
  for (const source of ['ebay-us', 'bestbuy', 'gsa-auctions']) {
    assert.equal((await marketTrial(['--provider=' + source, ...us.slice(1)])).state, 'blocked');
  }
  const source = defaultRegistry.get('ebay-us')!;
  const denied = { ...source, definition: { ...source.definition, cost: 'paid', credentials: undefined } };
  t.mock.method(defaultRegistry, 'get', () => denied);
  assert.equal((await marketTrial(['--provider=ebay-us', ...us.slice(1)])).reason, 'source_refused');
  assert.equal(f.calls.length, 0);
});

test('one AU trial checks policy and variants, reopens SQLite, filters stock and returns only aggregates', async t => {
  const f = fixture(t);
  t.mock.method(bucketFor('littlebirdelectronics.com.au', 0.75, 1), 'acquire', async () => {});
  const product = { title: 'Private NVMe SSD', handle: 'private-ssd', variant_count: 2 };
  const origin = 'https://littlebirdelectronics.com.au';
  f.respond(url => {
    if (url === origin + '/robots.txt') return new Response('User-agent: *\nAllow: /');
    if (url.endsWith('/products?q=NVMe&per_page=25&page=1')) {
      return Response.json({ products: [product], meta: { total: 1, per_page: 25, total_pages: 1, page: 1 } });
    }
    if (url.endsWith('/products/private-ssd')) return Response.json({ product: {
      ...product, vendor: 'Private vendor', in_stock: true, url: '/products/private-ssd',
      variants: [1, 2].map(id => ({
        id, sku: 'private-sku-' + id, title: id + 'TB', price: 77 * id, price_currency: 'AUD',
        available_quantity: id === 1 ? 4 : 0, in_stock: id === 1,
      })),
    } });
    throw Error('unrecognized path');
  });
  const result = await marketTrial([...au, '--run']);
  assert.equal(result.state, 'measured');
  assert.equal(result.outcome, 'matched');
  assert.equal(result.currency, 'AUD');
  assert.equal(result.requests, 3);
  assert.equal(result.successfulRequests, 3);
  assert.equal(result.quality.sourceRows, 2);
  assert.equal(result.quality.matched, 1);
  assert.equal(result.matchedReopened, 1);
  assert.equal(result.matchedVerified, 1);
  assert.equal(result.lifecycle.unavailable, 1);
  assert.equal(result.reopened, 2);
  assert.equal(result.identified, 2);
  assert.equal(result.fixedAsks, 2);
  assert.equal(result.retained, 0);
  assert.equal(f.calls.length, 3);
  assert.ok(f.options.every(options => options.redirect === 'manual'));
  assert.doesNotMatch(JSON.stringify(result), /private|nvme|\.sqlite|https?:|\.com\.au/i);
});

test('the US request ceiling fences a salvaged page and cache evidence never enters inventory', async t => {
  const f = fixture(t);
  let cache = false;
  f.respond(() => new Response('ok', { headers: cache ? { Age: '0' } : {} }));
  const id = 'gsa-auctions';
  const mock = defineProvider({
    definition: { ...defaultRegistry.get(id)!.definition },
    async fetch(ctx) {
      const read = () => providerFetch('https://private.invalid/page', {
        providerId: id, signal: ctx.signal, rps: 100, retries: 0,
      });
      await read();
      if (!cache) {
        try { await read(); } catch { /* Simulate an adapter returning its earlier complete page. */ }
      }
      return [{ externalId: 'private-row', title: 'NVMe SSD 1TB', url: 'https://gsaauctions.gov/private',
        price: 99, currency: 'USD', availability: 'active' }];
    },
  });
  t.mock.method(defaultRegistry, 'get', () => mock);
  const partial = await marketTrial(us);
  assert.equal(partial.state, 'measured');
  assert.equal(partial.requests, 1);
  assert.equal(partial.denied, 1);
  assert.equal(partial.outcome, 'partial');
  assert.equal(partial.reopened, 1);
  assert.equal(partial.lifecycle.unknown, 1);
  assert.equal(partial.matchedVerified, 0);
  cache = true;
  const cached = await marketTrial(us);
  assert.equal(cached.state, 'measured');
  assert.equal(cached.outcome, 'cached');
  assert.equal(cached.quality.cacheHits, 1);
  assert.equal(cached.reopened, 0);
  assert.equal(cached.matchedVerified, 0);
  assert.equal(f.calls.length, 2);
});
