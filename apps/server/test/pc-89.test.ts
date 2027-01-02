import test from 'node:test';
import assert from 'node:assert/strict';
import { checked, type AuctionEvent } from '../src/valuation/auction-outcomes/event.js';

const lot = { publisher: 'sales', sale: 'a', lot: 'lot1' };
const usd = { amount: 85, currency: 'USD' };
function event(at: number, kind: AuctionEvent['kind'], extra = {}): AuctionEvent {
  return { ...lot, at, known: at, edition: 'one', id: 'e' + at, kind, ...extra } as AuctionEvent;
}

test('PC-89 validates dates, native whole-lot amounts and references explicitly', () => {
  assert.throws(() => checked(event(1, 'bid', { money: { ...usd, amount: 99.991 } })));
  assert.throws(() => checked(event(1, 'settlement')));
  assert.throws(() => checked(event(1, 'closed', { known: 0 })));
  assert.throws(() => checked(event(2, 'extension', { deadline: 1 })));
  assert.equal(checked(event(1, 'opening', { money: usd })).kind, 'opening');
});
