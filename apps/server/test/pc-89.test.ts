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

import { auctionLedger } from '../src/valuation/auction-outcomes/ledger.js';
import { at, proof, receipt } from './valuation-fixture.js';

test('PC-89 reopens after apparent expiry and separates reserve, cancellation, no bids and relists', () => {
  const events = [event(1, 'deadline', { deadline: 3 }), event(5, 'extension', { deadline: 8 })];
  const status = (t: number) => auctionLedger(events, t).results[0]?.status;
  assert.equal(status(4), 'deadline_passed');
  assert.equal(status(6), 'scheduled');
  events.push(event(8, 'closed'), event(9, 'reserve_unmet'), event(10, 'relisted'));
  assert.equal(auctionLedger(events, 9).results[0]?.reserve, false);
  assert.equal(status(10), 'relisted');
  assert.equal(auctionLedger([event(1, 'no_bids'), event(2, 'cancelled', { sale: 'b' })], 5).results.length, 2);
  assert.equal(auctionLedger([event(1, 'withdrawn')], 2).closingAmounts, 0);
  assert.equal(auctionLedger([event(1, 'reserve_unmet'), event(2, 'winning_amount', { money: usd })], 3).closingAmounts, 0);
});

test('PC-89 replays explicit corrections in knowledge order, withholding collisions', () => {
  const first = event(2, 'winning_amount', { money: usd });
  const second = event(2, 'cancelled', { edition: 'two', known: 9, replaces: { id: 'e2', edition: 'one' } });
  const events = [second, first, first];
  assert.equal(auctionLedger(events, 8).closingAmounts, 1);
  const after = auctionLedger(events, 9);
  assert.deepEqual([after.accepted, after.corrections, after.duplicates, after.closingAmounts], [2, 1, 1, 0]);
  assert.throws(() => auctionLedger([first, { ...first, known: 3 }], 8));
  assert.throws(() => auctionLedger([first, { ...second, sale: 'other' }], 10));
});

test('PC-89 records a price independently of late operator-substantiated payment', () => {
  const events = [event(at, 'winning_amount', { money: usd }), event(at + 400, 'settlement', { observationId: 1 })];
  const row = { ...lot, read: receipt, observedMs: at - 5, knownMs: at + 500,
    saleRecord: { ...usd, observationId: 1, soldMs: at, verified: true as const, source: 'synthetic', proof } };
  assert.equal(auctionLedger(events, at + 450, [row]).substantiatedPayments, 0);
  assert.equal(auctionLedger(events, at + 500, []).substantiatedPayments, 0);
  assert.equal(auctionLedger(events, at + 500, [{ ...row, read: () => Buffer.from('incorrect') }]).substantiatedPayments, 0);
  assert.equal(auctionLedger(events, at + 500, [{ ...row, lot: 'other' }]).substantiatedPayments, 0);
  assert.equal(auctionLedger(events, at + 500, [row]).substantiatedPayments, 1);
  assert.throws(() => auctionLedger(events, at + 500, [row, row]));
});

import { readFileSync } from 'node:fs';
import { archiveEvents } from '../src/valuation/auction-outcomes/archive.js';

test('PC-89 the actual federal archive adds no winners or paid orders', () => {
  const data = JSON.parse(readFileSync(new URL('../../web/src/data/gsa-archive.json', import.meta.url), 'utf8'));
  const events = [...data.lots, ...data.openings].flatMap(row => archiveEvents(row, data.revision, data.generated));
  const through = Date.parse(data.generated + 'T23:59:59.999Z');
  assert.equal(auctionLedger(events, through - 1).deferred, events.length);
  const report = auctionLedger(events, through);
  assert.equal(report.unknownOutcomes, data.lots.length + data.openings.length);
  assert.equal(report.substantiatedPayments, 0);
  assert.equal(report.closingAmounts, 0);
  assert.equal(report.results.filter(r => r.transitions.bid).length, data.lots.length);
  assert.equal(report.results.filter(r => r.transitions.opening).length, data.openings.length);
});
