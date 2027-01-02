import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { retailProvider } from '../src/catalog/retail.js';
import { startProviderQuality } from '../src/runtime/quality.js';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeWootQuota, reserveWoot } from '../src/transports/woot.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';

function allowance(t: TestContext, amount: number) {
  const dir = mkdtempSync(join(tmpdir(), 'woot-quota-'));
  const path = join(dir, 'daily.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeWootQuota(path, amount);
  const before = process.env.PC_SCOUT_WOOT_BUDGET_DB;
  process.env.PC_SCOUT_WOOT_BUDGET_DB = path;
  t.after(() => {
    if (before === undefined) delete process.env.PC_SCOUT_WOOT_BUDGET_DB;
    else process.env.PC_SCOUT_WOOT_BUDGET_DB = before;
  });
  t.mock.method(bucketFor('developer.woot.com', 1, 1), 'acquire', async () => {});
  t.mock.method(Date, 'now', () => Date.UTC(2027, 0, 1, 12));
  return path;
}

test('daily Woot reservations persist on reopen and stop at the shared UTC allowance', t => {
  const path = allowance(t, 2);
  assert.throws(() => reserveWoot(undefined));
  assert.throws(() => reserveWoot('relative'));
  assert.throws(() => initializeWootQuota(path, 1001));
  assert.throws(() => initializeWootQuota(path, 100));
  reserveWoot(path);
  reserveWoot(path);
  assert.throws(() => reserveWoot(path), /allowance/);
  const clock = t.mock.method(Date, 'now', () => Date.UTC(2027, 0, 1, 11));
  assert.throws(() => reserveWoot(path));
  clock.mock.mockImplementation(() => Date.UTC(2027, 0, 1, 23, 59, 59));
  assert.throws(() => reserveWoot(path));
  clock.mock.mockImplementation(() => Date.UTC(2027, 0, 2));
  reserveWoot(path);
});

test('Woot Computers follows local pages, resolves variable prices and skips gated and expired deals, and keeps sold-out evidence', async t => {
  allowance(t, 3);
  for (const [key, v] of Object.entries({ PC_SCOUT_MODE: 'live', WOOT_API_KEY: 'mock' })) {
    const before = process.env[key];
    process.env[key] = v;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const uuid = (i: number) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
  const offer = {
    OfferId: uuid(1), Title: 'DDR5 RAM 32GB', Url: 'https://computers.woot.com/offers/ram',
    EndDate: '2030-02-02T00:00:00Z', IsAvailableOnMobileAppOnly: false, IsSoldOut: false,
    SalePrice: { Minimum: 100, Maximum: 100 }, ListPrice: [{ Minimum: 150, Maximum: 150 }],
  };
  let page = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('x-api-key'), 'mock');
    if (url === 'https://developer.woot.com/getoffers') {
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(String(init.body)), [uuid(4)]);
      return Response.json([{ Id: uuid(4), Items: [
        { Id: uuid(5), Title: 'DDR5 RAM', SalePrice: 128, Win: 'KIT', Asin: 'B123456789',
          Attributes: [{ Key: 'Capacity', Value: '32GB' }] },
        { Id: uuid(6), Title: 'DDR5 RAM 64GB', SalePrice: 245 },
      ] }]);
    }
    assert.equal(url, 'https://developer.woot.com/feed/Computers?page=' + ++page);
    return Response.json(page === 1 ? { Items: [
      offer, { ...offer, OfferId: uuid(2), IsAvailableOnMobileAppOnly: true },
      { ...offer, OfferId: uuid(3), EndDate: '2020-01-01T00:00:00Z' },
      { ...offer, OfferId: uuid(4), SalePrice: { Minimum: 128, Maximum: 245 } },
    ], TotalPages: 2 } : [offer, { ...offer, OfferId: uuid(7), IsSoldOut: true }]);
  });
  const source = retailProvider('woot', JSON.stringify({ woot: {
    route: 'api', permission: 'collection-comparison-and-history', region: 'US', currency: 'USD',
    until: new Date(Date.now() + 60_000).toISOString(),
  } }));
  const quality = startProviderQuality();
  const result = await quality.run(() => source.search({
    signal: new AbortController().signal, query: { mode: 'part', q: 'DDR5' }, limit: 5, budgetMs: 5000,
    now: () => Date.UTC(2026, 0, 1), log: () => {},
  }));
  assert.equal(result.pages, 2);
  assert.equal(result.listings.length, 4);
  assert.equal(result.listings[0]?.price.amount, 100);
  assert.equal(result.listings[0]?.originalPrice?.amount, 150);
  assert.equal(result.listings[0]?.totalPrice, undefined);
  assert.equal(result.listings[1]?.identifiers?.asin, 'B123456789');
  assert.equal(result.listings[1]?.price.amount, 128);
  assert.match(result.listings[1]!.title, /32GB/);
  assert.equal(result.listings[2]?.price.amount, 245);
  assert.equal(result.listings[3]?.quantity, 0);
  assert.deepEqual(quality.snapshot(result).reasons, { not_offer: 2 });
});

const uuid = (i: number) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
const end = '2027-01-02T00:00:00Z';
const deal = (i: number, mixed = false) => ({
  OfferId: uuid(i), Title: 'DDR5 RAM 32GB', Url: 'https://computers.woot.com/offers/ram',
  EndDate: end, IsAvailableOnMobileAppOnly: false, IsSoldOut: false,
  SalePrice: { Minimum: 100, Maximum: mixed ? 200 : 100 },
});

function search(t: TestContext, limit: number) {
  allowance(t, limit);
  for (const [name, value] of Object.entries({ WOOT_API_KEY: 'mock', PC_SCOUT_MODE: 'live' })) {
    const before = process.env[name];
    process.env[name] = value;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const provider = retailProvider('woot', JSON.stringify({ woot: {
    route: 'api', permission: 'collection-comparison-and-history', region: 'US', currency: 'USD',
    until: new Date(Date.now() + 60_000).toISOString(),
  } }));
  return (now = Date.now) => provider.search({
    query: { mode: 'part', q: 'DDR5' }, signal: new AbortController().signal,
    budgetMs: 5_000, limit: 100, now, log: () => {},
  });
}

test('mixed parents count partial detail reads and reconcile repeated and contradictory child prices', async t => {
  const run = search(t, 2);
  t.mock.method(globalThis, 'fetch', async (url: string) => url.endsWith('getoffers')
    ? Response.json([{ Id: uuid(10), IsSoldOut: false, Items: [
      { Id: uuid(5), SalePrice: 128 }, { Id: uuid(5), SalePrice: 128 }, { Id: uuid(6), SalePrice: 999 },
    ] }]) : Response.json([deal(10, true), deal(11, true)]));
  const q = startProviderQuality();
  const result = await q.run(() => run());
  assert.equal(result.truncated, true);
  assert.deepEqual(result.listings.map(r => r.externalId), [uuid(10) + ':' + uuid(5)]);
  assert.equal(result.listings[0]?.availability, undefined);
  assert.equal(result.listings[0]?.totalPrice, undefined);
  const counts = q.snapshot(result);
  assert.deepEqual([counts.requests, counts.duplicates, counts.extractionRejected], [2, 1, 2]);
  assert.deepEqual(counts.reasons, { parse_drift: 1, unsupported_layout: 1 });
});

test('exhaustion before detail keeps the fixed parent unverified and suppresses subsequent network use', async t => {
  const run = search(t, 1);
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json([deal(1), deal(2, true)]));
  const q = startProviderQuality();
  const result = await q.run(() => run());
  assert.equal(result.truncated, true);
  assert.equal(q.snapshot(result).capped, 1);
  assert.equal(result.listings[0]?.availability, undefined);
  await assert.rejects(run(), /allowance/);
  assert.equal(calls.mock.callCount(), 1);
});

test('Woot drops ended offers on a due read, including expiry between parent and detail', async t => {
  const run = search(t, 6);
  let now = Date.parse(end) - 1;
  let closing = false;
  const calls = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (!url.endsWith('getoffers')) return Response.json([
      deal(1, true), { ...deal(2), IsAvailableOnMobileAppOnly: true },
      { ...deal(3), EndDate: '2027-02-30T12:00:00Z' },
    ]);
    if (closing) now++;
    return Response.json([{ Id: uuid(1), Items: [{ Id: uuid(9), SalePrice: 123 }] }]);
  });
  const before = await run(() => now);
  assert.equal(before.listings.length, 1);
  assert.equal(before.listings[0]?.endsAt, new Date(end).toISOString());
  closing = true;
  assert.equal((await run(() => now)).listings.length, 0);
  assert.equal((await run(() => now)).listings.length, 0);
  assert.equal(calls.mock.callCount(), 5);
});
