import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RawListing, SearchContext } from '@pc-scout/core';
import { defineProvider, providerReadiness, scoutMode } from '../src/catalog/define.js';
import { defaultRegistry } from '../src/catalog/index.js';
import { generateFixtureListings } from '../src/fixtures/generator.js';

const definition = {
  id: 'unit', name: 'Offline test', tier: 'T1', cost: 'free_open', category: 'retailer',
  kinds: ['part'], regions: ['US'], rateLimit: { rps: 1 }, nativeFacets: [],
} satisfies Parameters<typeof defineProvider>[0]['definition'];
const ctx: SearchContext = {
  query: { mode: 'part', category: 'memory', q: 'DDR5' },
  signal: new AbortController().signal, limit: 5, budgetMs: 2000, now: Date.now, log: () => {},
};
const good: RawListing = {
  externalId: '1', title: '32GB DDR5 memory', price: 140, currency: 'USD',
  url: 'https://merchant.example.org/part/1',
};

async function withMode(mode: string, action: () => Promise<void>) {
  const previous = process.env.PC_SCOUT_MODE;
  try {
    process.env.PC_SCOUT_MODE = mode;
    await action();
  } finally {
    if (previous === undefined) delete process.env.PC_SCOUT_MODE;
    else process.env.PC_SCOUT_MODE = previous;
  }
}

test('only explicit live mode can access the network', () => withMode('liv', async () => {
  let called = false;
  const source = defineProvider({ definition, fixtureCount: 1, fetch: async () => { called = true; return [good]; } });
  assert.equal(scoutMode(), 'fixtures');
  assert.equal((await source.probe!(ctx.signal)).state, 'unprobed');
  const { listings } = await source.search(ctx);
  assert.match(listings[0]!.url, /\.invalid\//);
  assert.equal(called, false);
}));

test('missing credentials, unsupported and disabled sources cannot consume a live slot', () => withMode('live', async () => {
  const source = defineProvider({
    definition: { ...definition, credentials: { env: ['PC_SCOUT_TEST_MISSING_KEY'], howTo: '', free: true } },
    fetch: async () => { throw Error('should not be invoked'); }, supports: () => true,
  });
  assert.equal(providerReadiness(source), 'needs_credentials');
  assert.equal(source.supports(ctx.query), false);
  await assert.rejects(source.search(ctx), { code: 'needs_credentials' });
  assert.equal((await source.probe!(ctx.signal)).state, 'needs_credentials');
  assert.equal(providerReadiness(defaultRegistry.get('google-shopping-serpapi')!), 'disabled');
  for (const id of ['newegg', 'shop-blackview', 'woo-pc-repair-shop', 'woo-refurb-shop-uk']) {
    const p = defaultRegistry.get(id)!;
    assert.equal(providerReadiness(p), 'fixture_only');
    assert.equal(p.supports(ctx.query), false);
    await assert.rejects(p.search(ctx), { code: 'fixture_only' });
    assert.equal((await p.probe!(ctx.signal)).ok, false);
  }
}));

test('a live probe requires a usable price, identifier and outbound URL', () => withMode('live', async () => {
  const bad = [
    { ...good, price: undefined },
    { ...good, externalId: 'undefined' },
    { ...good, url: 'https://example-demo.invalid/1' },
    { ...good, url: 'javascript:void(0)' },
    { ...good, url: 'https://user:password@merchant.example.org/path' },
  ];
  const unavailable: RawListing[] = [
    { ...good, quantity: 0 }, { ...good, availability: 'removed' },
    { ...good, endsOn: '2001-01-01', listingType: 'auction' },
    { ...good, listingType: 'wanted' },
  ];
  // Withdrawal and deadline observations still belong in the historical ledger.
  for (const [rows, state, usable, normalized] of [
    [unavailable, 'rejected', 0, 4], [[], 'empty', 0, 0], [bad, 'rejected', 0, 0], [[good, ...bad], 'usable', 1, 1],
  ] as const) {
    const source = defineProvider({ definition, fetch: async () => [...rows] });
    assert.equal(providerReadiness(source), 'ready');
    assert.deepEqual(await source.probe!(ctx.signal), { tier: 'T1', received: rows.length, usable, ok: usable > 0, state });
    assert.equal((await source.search(ctx)).listings.length, normalized);
  }
  const failed = defineProvider({ definition, fetch: async () => { throw Error('test-secret'); } });
  const report = await failed.probe!(ctx.signal);
  assert.equal(report.state, 'failed');
  assert.doesNotMatch(JSON.stringify(report), /test-secret/);
}));

test('generated memory kits, auction timing and free shipping are internally consistent', () => {
  const rows = generateFixtureListings({
    providerId: 'test', providerName: 'test', kind: 'part', category: 'memory', count: 100, query: 'DDR5',
  });
  for (const item of rows) {
    const match = item.title.match(/^(\d+)GB \(2x(\d+)GB\) DDR5/);
    assert.ok(match);
    assert.equal(Number(match[1]), 2 * Number(match[2]));
    assert.equal(item.listingType === 'auction', Boolean(item.auction?.endsAt));
    if (item.freeShipping) assert.equal(item.shippingCost, 0);
  }
});

test('semantic access checks reject populated but unusable settings before planning or probing', () => withMode('live', async () => {
  const old = { ...process.env };
  const keys = ['REDDIT_OAUTH_TOKEN', 'REDDIT_USER_AGENT', 'REDDIT_APPROVED_HARDWARESWAP', 'PC_SCOUT_GSA_APPROVAL', 'GSA_AUCTIONS_API_KEY'];
  const gsa = defaultRegistry.get('gsa-auctions')!;
  const community = defaultRegistry.get('r-hardwareswap')!;
  try {
    for (const value of ['  ', 'DEMO_KEY', ' demo_key ', 'two keys']) {
      process.env.GSA_AUCTIONS_API_KEY = value;
      assert.equal(providerReadiness(gsa), 'needs_credentials');
      assert.equal(gsa.supports(ctx.query), false);
      assert.equal((await gsa.probe!(ctx.signal)).state, 'needs_credentials');
    }
    process.env.PC_SCOUT_GSA_APPROVAL = 'free-us-comparison-and-history-through:2099-12-31';
    process.env.GSA_AUCTIONS_API_KEY = 'mock-key';
    assert.equal(providerReadiness(gsa), 'ready');
    process.env.REDDIT_OAUTH_TOKEN = 'mock-token';
    process.env.REDDIT_USER_AGENT = 'test:pcscout:1.0 (by /u/example)';
    process.env.REDDIT_APPROVED_HARDWARESWAP = 'false';
    assert.equal(providerReadiness(community), 'needs_credentials');
    assert.equal(community.supports(ctx.query), false);
    process.env.REDDIT_APPROVED_HARDWARESWAP = 'history-and-deletions-managed:backups-and-caches:2099-12-31:60';
    assert.equal(providerReadiness(community), 'ready');
    process.env.REDDIT_USER_AGENT = 'unknown';
    assert.equal(providerReadiness(community), 'needs_credentials');
    process.env.REDDIT_USER_AGENT = 'test:pcscout:1.0 (by /u/example)';
    process.env.REDDIT_OAUTH_TOKEN = 'broken key';
    assert.equal(providerReadiness(community), 'needs_credentials');
    await assert.rejects(community.search(ctx), { code: 'needs_credentials' });
  } finally {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  }
}));

test('the planner skips requests whose adapter never reports required evidence', () => withMode('live', async () => {
  const old = process.env.GSA_AUCTIONS_API_KEY;
  const oldApproval = process.env.PC_SCOUT_GSA_APPROVAL;
  try {
    process.env.PC_SCOUT_GSA_APPROVAL = 'free-us-comparison-and-history-through:2099-12-31';
    process.env.GSA_AUCTIONS_API_KEY = 'mock-key';
    const gsa = defaultRegistry.get('gsa-auctions')!;
    const auction = { mode: 'pc' as const, listingTypes: ['auction' as const] };
    assert.equal(gsa.supports(auction), true);
    assert.equal(gsa.supports({ ...auction, excludeLots: true }), false);
    assert.equal(gsa.supports({ ...auction, endingWithinHours: 12 }), false);
    assert.equal(gsa.supports({ ...auction, radiusKm: 20 }), false);
    assert.equal(defaultRegistry.get('dealnews')!.supports(auction), false);
    assert.deepEqual(defaultRegistry.get('r-hardwareswap')!.definition.listingTypes, ['classified']);
    assert.deepEqual(defaultRegistry.get('r-buildapcsales')!.definition.listingTypes, ['fixed']);
  } finally {
    if (oldApproval === undefined) delete process.env.PC_SCOUT_GSA_APPROVAL;
    else process.env.PC_SCOUT_GSA_APPROVAL = oldApproval;
    if (old === undefined) delete process.env.GSA_AUCTIONS_API_KEY;
    else process.env.GSA_AUCTIONS_API_KEY = old;
  }
}));
