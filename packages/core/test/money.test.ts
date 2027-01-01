import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMoney, normalizeListing, parsePrice, setRates, tryConvert } from '../src/index.js';
import type { RawListing } from '../src/index.js';

const listing = (patch: Partial<RawListing> = {}) => normalizeListing({
  externalId: 'test-1', url: 'https://market.example/items/1', title: '32GB DDR5', price: 200, ...patch,
}, { kind: 'part', provider: { id: 'source', name: 'Source', tier: 'T1' }, targetCurrency: 'USD' });

test('distinguish thousands, decimals and regional currency markers', () => {
  for (const [text, amount, currency] of [
    ['$1,200', 1200, 'USD'], ['$1,200.00', 1200, 'USD'], ['1.234,56 €', 1234.56, 'EUR'],
    ['1 234,50 EUR', 1234.50, 'EUR'], ['CHF 1’234.50', 1234.50, 'CHF'],
    ['C$1,299', 1299, 'CAD'], ['A$5.25', 5.25, 'AUD'], ['R$90,50', 90.50, 'BRL'],
    ['NZ$11', 11, 'NZD'], ['HK$240', 240, 'HKD'], ['1.500', 1500, 'USD'],
    ['₹1,29,000.50', 129000.50, 'INR'], ['¥1,200', 1200, 'JPY'], ['KWD 1.234', 1.234, 'KWD'],
  ] as const) assert.deepEqual(parsePrice(text), { amount, currency }, text);
  assert.deepEqual(parsePrice('$300', 'cad'), { amount: 300, currency: 'CAD' });
  assert.deepEqual(parsePrice('1200 kr', 'NOK'), { amount: 1200, currency: 'NOK' });
});

test('reject ambiguous prices, mixed currencies, malformed grouping and invalid offers', () => {
  for (const value of ['10 USD €', '$40-$50', '$40 + $5', '2 x $100', '0.001', '1,20,3', '12.3.4',
    '1.00.00', '($49)', '1e5', '-1', '100 kr', 'none', -5, NaN, Infinity, 2 ** 53]) {
    assert.equal(parsePrice(value), null, String(value));
  }
  assert.equal(listing({ price: 0 }), null);
  assert.equal(listing({ price: { amount: 3, currency: 'XQQ' } }), null);
  assert.equal(listing({ url: 'javascript:alert(1)' }), null);
  assert.equal(listing({ externalId: 'undefined' }), null);
});

test('keep unknown delivery and unavailable FX separate from zero-cost shipping', () => {
  assert.equal(listing()!.totalPrice, undefined);
  assert.equal(listing({ shippingCost: -1 })!.totalPrice, undefined);
  assert.equal(listing({ localPickupOnly: true, shippingCost: 0 })!.totalPrice, undefined);
  assert.equal(listing({ shippingCost: 10, freeShipping: true })!.shipping.free, false);
  assert.equal(listing({ freeShipping: true })!.totalPrice!.amount, 200);
  assert.equal(listing({ shippingCost: 0 })!.totalPriceConverted!.amount, 200);
  assert.equal(listing({ shippingCost: 'C$13.60' })!.totalPrice!.amount, 210);
  const native = listing({ currency: 'ISK', shippingCost: 2 })!;
  assert.equal(native.price.currency, 'ISK');
  assert.equal(native.priceConverted, undefined);
  assert.equal(native.totalPriceConverted, undefined);
  assert.equal(listing({ shippingCost: { amount: 2, currency: 'ISK' } })!.totalPrice, undefined);
  assert.throws(() => addMoney({ amount: 50, currency: 'USD' }, native.price));
  setRates({ USD: 2, CAD: 0, EUR: Infinity });
  assert.deepEqual(tryConvert({ amount: 1.36, currency: 'CAD' }, 'USD'), { amount: 1, currency: 'USD' });
});

test('auction preserves the current bid separately from a fixed price', () => {
  const l = listing({ auction: { currentBid: 123, buyItNow: 190, bids: 8 }, originalPrice: 270 })!;
  assert.equal(l.listingType, 'auction');
  assert.equal(l.price.amount, 123);
  assert.equal(l.auction?.buyItNow?.amount, 190);
  assert.equal(l.discountPct, undefined);
  assert.equal(l.conditionKnown, false);
});
