import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveredCost, precision, validFx, type Costs, type FxSnapshot } from '../src/valuation/cost.js';

const at = Date.UTC(2026, 9, 3);
const day = 86_400_000;
const order: Costs = {
  destination: 'US-MO', quantity: 2, shipping: { min: 3.25, max: 3.25 },
  tax: 1.01, fees: 0.29, duty: 0,
};
const fx: FxSnapshot = { source: 'fixture', from: 'EUR', to: 'USD', asOf: at - day, rate: '1.125' };
const quote = (changes: Partial<Costs> = {}) => deliveredCost(19.99, 'USD', { ...order, ...changes }, 'USD', at, null, day);
const convert = (rate: FxSnapshot | null) => deliveredCost(19.99, 'EUR', order, 'USD', at, rate, day);

test('applies quantity only to items, charges once, and preserves zero charges', () => {
  assert.deepEqual(quote(), {
    status: 'complete', totalMinor: 4453, minMinor: 4453, maxMinor: 4453, itemMinor: 1999,
    reasons: [], fx: null, fxAgeMs: null,
  });
  assert.equal(quote({ shipping: { min: 0, max: 0 } }).totalMinor, 4128);
  assert.equal(quote({ quantity: 1 }).totalMinor, 2454);
});

test('uncertainty is explicit even when lower bounds are cheap', () => {
  const range = quote({ shipping: { min: 0, max: 5.30 } });
  assert.equal(range.status, 'incomplete');
  assert.equal(range.totalMinor, null);
  assert.equal(range.minMinor, 4128);
  assert.equal(range.maxMinor, 4658);
  assert.deepEqual(range.reasons, ['shipping-range']);
  for (const key of ['shipping', 'tax', 'duty', 'fees'] as const) {
    const unknown = quote({ [key]: null });
    assert.equal(unknown.status, 'incomplete');
    assert.equal(unknown.totalMinor, null);
    assert.equal(unknown.maxMinor, null);
    assert.deepEqual(unknown.reasons, ['unknown-' + key]);
  }
  const unknown = quote({ shipping: null, tax: null, duty: null, fees: null });
  assert.equal(unknown.minMinor, 3998);
  assert.equal(unknown.reasons.length, 4);
});

test('FX uses the historical direct pair, permits the freshness boundary and retains its evidence', () => {
  assert.equal(validFx(fx), true);
  const result = convert(fx);
  assert.equal(result.totalMinor, 5010);
  assert.equal(result.itemMinor, 2249);
  assert.deepEqual(result.fx, fx);
  assert.equal(result.fxAgeMs, day);
  assert.deepEqual(convert(null).reasons, ['missing-fx']);
  assert.deepEqual(convert({ ...fx, asOf: at - day - 1 }).reasons, ['stale-fx']);
  assert.deepEqual(convert({ ...fx, asOf: at + 1 }).reasons, ['future-fx']);
  assert.equal(convert({ ...fx, from: 'USD', to: 'EUR' }).status, 'invalid');
  for (const asOf of [at + 1, at - day - 1]) {
    const unavailable = convert({ ...fx, asOf });
    assert.equal(unavailable.status, 'incomplete');
    assert.equal(unavailable.itemMinor, null);
    assert.equal(unavailable.minMinor, null);
    assert.equal(unavailable.totalMinor, null);
  }
});

test('respects source and target precision and rounds the order once, half up', () => {
  const free = { ...order, shipping: { min: 0, max: 0 }, fees: 0, tax: 0 };
  const half = deliveredCost(0.01, 'EUR', free, 'USD', at, { ...fx, rate: '1.5' }, day);
  assert.equal(half.itemMinor, 2);
  assert.equal(half.totalMinor, 3);
  assert.equal(precision('JPY'), 0);
  assert.equal(precision('KWD'), 3);
  assert.equal(precision('XXX'), null);
  for (const code of ['HUF', 'COP', 'IDR']) {
    assert.equal(precision(code), 2);
    assert.equal(deliveredCost(1.23, code, free, code, at, null, day).totalMinor, 246);
  }
  const rounded = deliveredCost(1, 'EUR', { ...free, shipping: { min: 0, max: 0.01 } }, 'USD', at, { ...fx, rate: '0.1' }, day);
  assert.equal(rounded.minMinor, rounded.maxMinor);
  assert.equal(rounded.totalMinor, null);
  assert.equal(rounded.status, 'incomplete');
  const dinar = deliveredCost(125, 'JPY', free, 'KWD', at, { ...fx, from: 'JPY', to: 'KWD', rate: '0.002' }, day);
  assert.equal(dinar.itemMinor, 250);
  assert.equal(dinar.totalMinor, 500);
  const yen = deliveredCost(1.125, 'KWD', free, 'JPY', at, { ...fx, from: 'KWD', to: 'JPY', rate: '500' }, day);
  assert.equal(yen.itemMinor, 563);
  assert.equal(yen.totalMinor, 1125);
  assert.equal(deliveredCost(1.1, 'JPY', free, 'JPY', at, null, day).status, 'invalid');
});

test('rejects malformed rates, unsupported currencies, bad amounts, time values and overflow', () => {
  for (const rate of ['0', '-1', '0.000', '0.0000000000001', ' 1', '1e5', 'NaN', '1.', '1.2.3']) {
    assert.equal(validFx({ ...fx, rate }), false);
    assert.equal(convert({ ...fx, rate }).status, 'invalid');
  }
  assert.equal(validFx({ ...fx, source: ' ' }), false);
  assert.equal(validFx({ ...fx, asOf: NaN }), false);
  assert.equal(validFx({ ...fx, from: 'XXX' }), false);
  assert.equal(validFx({ ...fx, from: fx.to }), false);
  for (const value of [NaN, Infinity, -1, 0, 0.001, 1e-10, 70368744177664.01, 1e30, Number.MAX_SAFE_INTEGER]) {
    assert.equal(deliveredCost(value, 'USD', order, 'USD', at, null, day).status, 'invalid');
    assert.equal(quote({ quantity: value }).status, 'invalid');
  }
  for (const changes of [
    { shipping: { min: 5, max: 4 } }, { shipping: { min: -1, max: 0 } },
    { destination: '' }, { fees: NaN }, { duty: -1 }, { tax: 1.234 },
  ]) assert.equal(quote(changes).status, 'invalid');
  assert.equal(deliveredCost(1, 'USD', order, 'USD', -1, null, day).status, 'invalid');
  assert.equal(deliveredCost(1, 'USD', order, 'USD', at, null, -1).status, 'invalid');
  assert.equal(deliveredCost(1, 'XXX', order, 'XXX', at, null, day).status, 'invalid');
  assert.equal(deliveredCost(1_000_000, 'EUR', order, 'USD', at, { ...fx, rate: '99999999999' }, day).status, 'invalid');
  assert.equal(convert({ ...fx, rate: '0.00000001' }).status, 'invalid');
});
