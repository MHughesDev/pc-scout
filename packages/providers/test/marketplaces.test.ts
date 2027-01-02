import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SearchContext } from '@pc-scout/core';
import { defaultRegistry } from '../src/catalog/index.js';
import { askingPrice } from '../src/catalog/community.js';

const context = (limit = 5): SearchContext => ({
  query: { mode: 'part', q: 'DDR5 2x16', category: 'memory' },
  budgetMs: 5000, signal: new AbortController().signal, limit, now: Date.now, log: () => {},
});
const summary = {
  itemId: 'sample', itemWebUrl: 'https://www.ebay.com/itm/123', title: '32GB DDR5 (2x16GB) RAM',
  price: { value: '220.00', currency: 'USD' }, buyingOptions: ['FIXED_PRICE'],
  seller: { username: 'test', feedbackPercentage: '98.4' },
};
const end = '2099-04-01T00:00:00.000Z';

async function offline(mock: (url: URL, headers: Headers) => Response, scenario: () => Promise<void>) {
  const original = globalThis.fetch;
  const previous = { ...process.env };
  try {
    process.env.PC_SCOUT_MODE = 'live';
    process.env.PC_SCOUT_EBAY_BROWSE_APPROVAL = 'free-production-comparison-and-history:US,GB,CA:2099-01-01T00:00:00Z';
    process.env.EBAY_CLIENT_ID = 'demo-id';
    process.env.EBAY_CLIENT_SECRET = 'demo-secret';
    process.env.REDDIT_OAUTH_TOKEN = 'mock-token';
    process.env.REDDIT_USER_AGENT = 'test:pcscout:0.1 (by /u/example)';
    process.env.REDDIT_APPROVED_HARDWARESWAP = 'history-and-deletions-managed:backups-and-caches:2099-12-31:60';
    globalThis.fetch = async (input, init) => mock(new URL(String(input)), new Headers(init?.headers));
    await scenario();
  } finally {
    globalThis.fetch = original;
    for (const key of ['PC_SCOUT_MODE', 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'PC_SCOUT_EBAY_BROWSE_APPROVAL',
      'REDDIT_OAUTH_TOKEN', 'REDDIT_USER_AGENT', 'REDDIT_APPROVED_HARDWARESWAP']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test('regional Browse requests share OAuth grants, never response bodies, and preserve auction evidence', async () => {
  let grants = 0;
  const sites: string[] = [];
  await offline((url, headers) => {
    if (url.pathname.endsWith('/oauth2/token')) {
      grants++;
      assert.match(headers.get('authorization')!, /^Basic /);
      return Response.json({ access_token: 'unit-' + grants, expires_in: 7200 });
    }
    const site = headers.get('x-ebay-c-marketplace-id')!;
    sites.push(site);
    assert.match(headers.get('authorization')!, /^Bearer unit-/);
    assert.equal(url.searchParams.get('q'), 'DDR5 2x16');
    assert.match(url.searchParams.get('filter')!, /AUCTION/);
    if (site === 'EBAY_CA' && grants === 1) return new Response(null, { status: 401 });
    return Response.json({ itemSummaries: [
      {
        ...summary, itemId: site, buyingOptions: ['AUCTION', 'FIXED_PRICE'],
        bidCount: 7, currentBidPrice: { value: '178', currency: 'USD' }, itemEndDate: end,
        shippingOptions: [{ shippingCost: { value: '11.99', currency: 'USD' } }],
      },
      summary,
      { ...summary, itemId: 'malformed', price: { value: '', currency: 'USD' } },
    ] });
  }, async () => {
    const search = (id: string) => defaultRegistry.get(id)!.search(context());
    const [us, gb] = await Promise.all([search('ebay-us'), search('ebay-gb')]);
    assert.equal(grants, 1);
    assert.equal(gb.listings[0]?.externalId, 'EBAY_GB');
    const [auction, fixed] = us.listings;
    assert.equal(us.listings.length, 2);
    assert.equal(auction?.externalId, 'EBAY_US');
    assert.equal(auction?.listingType, 'auction');
    assert.equal(auction?.auction?.bids, 7);
    assert.equal(auction?.auction?.currentBid?.amount, 178);
    assert.equal(auction?.auction?.buyItNow?.amount, 220);
    assert.equal(auction?.endsAt, end);
    assert.equal(auction?.shipping.cost?.amount, 11.99);
    assert.equal(auction?.totalPrice?.amount, 189.99);
    assert.equal(auction?.seller.rating, 98.4 / 100);
    assert.equal(fixed?.listingType, 'fixed');
    assert.equal(fixed?.auction, undefined);
    assert.equal(fixed?.shipping.cost, undefined);
    await search('ebay-ca');
    assert.equal(grants, 2);
    assert.deepEqual(sites.sort(), ['EBAY_CA', 'EBAY_CA', 'EBAY_GB', 'EBAY_US']);
  });
});

test('paging retains partial offers without forwarding credentials to the next URL', async () => {
  const offsets: number[] = [];
  await offline((url) => {
    assert.equal(url.hostname, 'api.ebay.com');
    if (url.pathname.endsWith('/oauth2/token')) return Response.json({ access_token: 'token', expires_in: 3600 });
    const offset = Number(url.searchParams.get('offset'));
    offsets.push(offset);
    if (offset === 400) return new Response(null, { status: 400 });
    return Response.json({
      next: 'https://external.invalid/do-not-request',
      itemSummaries: [summary, { ...summary, itemId: 'extra-' + offset }],
    });
  }, async () => {
    const result = await defaultRegistry.get('ebay-us')!.search(context(600));
    assert.deepEqual(offsets, [0, 200, 400]);
    assert.deepEqual(result.listings.map((i) => i.externalId), ['sample', 'extra-0', 'extra-200']);
  });
});

test('community price parser rejects ambiguous currencies, totals, historical prices and discounts', () => {
  assert.deepEqual(askingPrice('Asking $1,200 shipped', 'US'), { currency: 'USD', amount: 1200 });
  assert.deepEqual(askingPrice('£184.50', 'GB'), { currency: 'GBP', amount: 184.5 });
  assert.deepEqual(askingPrice('CAD 175', '*'), { currency: 'CAD', amount: 175 });
  assert.deepEqual(askingPrice('180 USD', '*'), { currency: 'USD', amount: 180 });
  assert.equal(askingPrice('$300', '*'), undefined);
  for (const s of ['$120 local $135 shipped', '$20 off', '$150-180', '$10 each', '$1.2k', 'sold $260', 'paid $125', '32GB DDR5', '$0', '€120,50']) {
    assert.equal(askingPrice(s, 'US'), undefined, s);
  }
});

test('only a priced community sale survives query mapping and normalization', async () => {
  const seller = { title: '[US-MO] [H] 32GB DDR5 2x16GB [W] PayPal', selftext: 'Asking $210 shipped.' };
  await offline((url, headers) => {
    assert.equal(url.hostname, 'oauth.reddit.com');
    assert.equal(url.pathname, '/r/hardwareswap/search');
    assert.equal(headers.get('authorization'), 'Bearer mock-token');
    assert.equal(headers.get('user-agent'), 'test:pcscout:0.1 (by /u/example)');
    assert.equal(url.searchParams.get('q'), 'DDR5 2x16');
    const rows = [
      seller, { ...seller, selftext: 'DM for details' }, { ...seller, selftext: '$30 or $40' },
      { ...seller, link_flair_text: 'Closed' },
      { ...seller, title: '[H] PayPal $210 [W] DDR5 RAM' },
      { ...seller, title: '[WTB] 32GB RAM $210' },
      { ...seller, title: '[PC] 32GB DDR5 RAM' },
      { ...seller, title: '[H] RAM [W] Graphics card' },
    ];
    return Response.json({ data: { children: rows.map((item, i) => ({
      data: { ...item, id: String(i), permalink: '/r/hardwareswap/comments/' + i + '/offer/' },
    })) } });
  }, async () => {
    const result = await defaultRegistry.get('r-hardwareswap')!.search(context(10));
    assert.equal(result.listings.length, 1);
    const [item] = result.listings;
    assert.equal(item?.price.amount, 210);
    assert.equal(item?.listingType, 'classified');
    assert.equal(item?.shipping.free, true);
    assert.equal(item?.seller.name, undefined);
    assert.deepEqual(item?.location, { country: 'US', region: 'MO' });
    assert.equal(item?.availability, undefined);
  });
});
