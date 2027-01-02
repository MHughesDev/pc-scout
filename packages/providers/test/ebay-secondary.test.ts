import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { passesQuery, type SearchQuery } from '@pc-scout/core';
import { defaultRegistry } from '../src/catalog/index.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';

const base = {
  itemId: 'v1|101|0', itemWebUrl: 'https://www.ebay.com/itm/101',
  title: 'OptiPlex desktop PC', price: { value: '100', currency: 'USD' },
  buyingOptions: ['FIXED_PRICE'],
};
const now = Date.parse('2026-10-30T12:00:00Z');

function offline(t: TestContext, reply: (url: URL, headers: Headers) => Response) {
  const old = { ...process.env };
  const keys = ['PC_SCOUT_MODE', 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'PC_SCOUT_EBAY_BROWSE_APPROVAL', 'EBAY_DETAIL_LIMIT', 'EBAY_CA_LANGUAGE', 'EBAY_BE_LANGUAGE'];
  t.after(() => {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, { PC_SCOUT_MODE: 'live', PC_SCOUT_EBAY_BROWSE_APPROVAL: 'free-production-comparison-and-history:US,GB,DE,AU,CA,AT,BE,CH,ES,FR,HK,IE,IT,NL,PL,SG:2099-01-01T00:00:00Z', EBAY_CLIENT_ID: 'mock', EBAY_CLIENT_SECRET: 'mock' });
  t.mock.method(bucketFor('api.ebay.com', 1), 'acquire', async () => {});
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.ebay.com');
    if (url.pathname.endsWith('/oauth2/token')) return Response.json({ access_token: 'offline', expires_in: 7200 });
    return reply(url, new Headers(init.headers));
  });
  return (region: string, query: SearchQuery = { mode: 'pc' }) => defaultRegistry.get('ebay-' + region)!.search({
    query, signal: new AbortController().signal, limit: 20, budgetMs: 5_000, now: () => now, log: () => {},
  });
}

test('Browse sends distinct marketplace and language headers, including French locale overrides', async t => {
  const seen: string[] = [];
  const search = offline(t, (url, headers) => {
    assert.equal(url.searchParams.get('fieldgroups'), 'EXTENDED');
    seen.push(headers.get('x-ebay-c-marketplace-id') + '/' + headers.get('accept-language'));
    return Response.json({ total: 0 });
  });
  const markets = ['US/en-US', 'GB/en-GB', 'DE/de-DE', 'AU/en-AU', 'CA/en-CA', 'AT/de-AT', 'BE/nl-BE', 'CH/de-CH',
    'ES/es-ES', 'FR/fr-FR', 'HK/zh-HK', 'IE/en-IE', 'IT/it-IT', 'NL/nl-NL', 'PL/pl-PL', 'SG/en-US'];
  for (const market of markets) await search(market.slice(0, 2).toLowerCase());
  process.env.EBAY_CA_LANGUAGE = 'fr-CA';
  process.env.EBAY_BE_LANGUAGE = 'fr-BE';
  await search('ca');
  await search('be');
  assert.deepEqual(seen, [...markets, 'CA/fr-CA', 'BE/fr-BE'].map(m => 'EBAY_' + m));
});

test('Browse requests all pickup fields together, limits geography and keeps pickup options separate from restrictions', async t => {
  const filters: string[] = [];
  const search = offline(t, (url) => {
    const params = url.searchParams;
    filters.push(params.get('filter')!);
    if (filters.length === 1) assert.equal(params.get('sort'), 'distance');
    else assert.equal(params.has('sort'), false);
    return Response.json({ itemSummaries: [{
      ...base, conditionId: '7000', shortDescription: 'Missing drive',
      seller: { username: 'example', sellerAccountType: 'BUSINESS', feedbackPercentage: '999', feedbackScore: 400 },
      itemLocation: { country: 'US', city: 'Joplin', stateOrProvince: 'MO', addressLine1: 'private' },
      distanceFromPickupLocation: { value: '5', unitOfMeasure: 'mi' },
      pickupOptions: [{ pickupLocationType: 'ARRANGED_LOCATION' }],
    }] });
  });
  const query: SearchQuery = { mode: 'pc', sort: 'distance', countries: ['US'], postalCode: '64843', radiusKm: 20,
    conditionGroups: ['broken'], endingWithinHours: 2 };
  const [row] = (await search('us', query)).listings;
  await search('gb', query);
  await search('us', { ...query, postalCode: '123,price:0' });
  assert.match(filters[0]!, /conditionIds:\{7000\}/);
  assert.match(filters[0]!, /itemEndDate:\[\.\.2026-10-30T14:00:00\.000Z\]/);
  assert.match(filters[0]!, /deliveryOptions:\{SELLER_ARRANGED_LOCAL_PICKUP\},pickupCountry:US,pickupPostalCode:64843,pickupRadius:20,pickupRadiusUnit:km/);
  for (const f of filters.slice(1)) assert.doesNotMatch(f, /pickup|deliveryOptions|64843|price:0/i);
  assert.equal(row?.condition, 'for_parts');
  assert.equal(row?.seller.type, 'business');
  assert.equal(row?.seller.rating, undefined);
  assert.equal(row?.seller.ratingCount, undefined);
  assert.equal(row?.location?.city, 'Joplin');
  assert.equal(row?.location?.region, 'MO');
  assert.equal(row?.location?.distanceKm, 5 * 1.609344);
  assert.doesNotMatch(JSON.stringify(row), /private/);
  assert.match(row?.pickupTerms ?? '', /pickup/i);
  assert.ok(!row?.shipping.localPickupOnly);
  assert.equal(row?.availability, undefined);
});

test('Browse keeps native money, skips restricted and malformed offers and does not treat an ask as a bid', async t => {
  const search = offline(t, () => Response.json({ itemSummaries: [
    { ...base, price: { ...base.price, convertedFromValue: '85', convertedFromCurrency: 'EUR' },
      buyingOptions: ['AUCTION', 'FIXED_PRICE'], bidCount: 0, shippingOptions: [{ shippingCost: base.price }] },
    { ...base, itemId: 'bad-end', itemEndDate: '2026-02-31T13:00:00Z' },
    { ...base, itemId: 'bad-bid', currentBidPrice: { value: 'oops', currency: 'USD' } },
    { ...base, itemId: 'restricted', priceDisplayCondition: 'DURING_CHECKOUT' },
    { ...base, itemId: 'expired', itemEndDate: '2020-01-01T00:00:00Z', buyingOptions: ['AUCTION'] },
  ] }));
  const { listings } = await search('fr');
  assert.deepEqual(listings.map(row => row.externalId), [base.itemId, 'expired']);
  const [row, expired] = listings;
  assert.deepEqual(row?.price, { amount: 85, currency: 'EUR' });
  assert.equal(row?.shipping.cost, undefined);
  assert.equal(row?.auction?.currentBid, undefined);
  assert.equal(row?.auction?.bids, 0);
  assert.deepEqual(row?.auction?.buyItNow, row?.price);
  assert.equal(passesQuery(expired!, { mode: 'pc' }), false);
});

test('opt-in getItem is bounded, ignores supplied URLs, keeps lot count separate from stock and reports unavailable inventory', async t => {
  const details: string[] = [];
  const search = offline(t, url => {
    if (url.pathname.endsWith('/search')) return Response.json({ itemSummaries: [101, 101, 102, 103].map(id => ({
      ...base, itemId: 'v1|' + id + '|0', buyingOptions: ['AUCTION', 'FIXED_PRICE'],
      itemHref: 'https://external.invalid/unsafe', currentBidPrice: { value: '50', currency: 'USD' },
    })) });
    const itemId = decodeURIComponent(url.pathname.split('/').at(-1)!);
    details.push(itemId);
    if (itemId !== base.itemId) return Response.json({ itemId, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] });
    return Response.json({
      itemId, lotSize: 12, mpn: 'A21-B', conditionDescription: 'Cracked chassis',
      localizedAspects: [{ name: 'Seller Warranty', value: 'None' }],
      buyingOptions: ['AUCTION'], currentBidPrice: { value: '60', currency: 'USD' },
      itemEndDate: '2099-01-02T01:00:00Z', bidCount: 4, reservePriceMet: false,
      estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'LIMITED_STOCK', estimatedAvailableQuantity: 2,
        deliveryOptions: ['SELLER_ARRANGED_LOCAL_PICKUP'] }],
    });
  });
  await search('us');
  assert.deepEqual(details, []);
  process.env.EBAY_DETAIL_LIMIT = '2';
  const { listings } = await search('us');
  assert.deepEqual(details, [base.itemId, 'v1|102|0']);
  const [lot, unavailable, unknown] = listings;
  assert.equal(lot?.lotSize, 12);
  assert.equal(lot?.quantity, 2);
  assert.equal(lot?.availability, 'active');
  assert.equal(lot?.price.amount, 60);
  assert.equal(lot?.auction?.currentBid?.amount, 60);
  assert.equal(lot?.auction?.bids, 4);
  assert.equal(lot?.auction?.reserveMet, false);
  assert.equal(lot?.auction?.buyItNow, undefined);
  assert.equal(lot?.shipping.localPickupOnly, true);
  assert.equal(lot?.damageNotes, 'Cracked chassis');
  assert.match(lot?.warrantyTerms ?? '', /None/);
  assert.equal(lot?.identifiers?.mpn, 'A21-B');
  assert.equal(passesQuery(lot!, { mode: 'pc', excludeLots: true }), false);
  assert.equal(unavailable?.availability, 'unavailable');
  assert.equal(unknown?.availability, undefined);
});

test('a mismatched detail cannot supply inventory from another offer or lot evidence', async t => {
  const search = offline(t, url => Response.json(url.pathname.endsWith('/search')
    ? { itemSummaries: [base] }
    : { itemId: 'v1|202|0', lotSize: 10, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] }));
  process.env.EBAY_DETAIL_LIMIT = '1';
  const result = await search('us');
  assert.ok(result.truncated);
  assert.equal(result.listings[0]?.externalId, base.itemId);
  assert.equal(result.listings[0]?.lotSize, undefined);
  assert.equal(result.listings[0]?.availability, undefined);
});
