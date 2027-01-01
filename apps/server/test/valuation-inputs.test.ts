import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { publishedRates } from '../src/fx.js';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { forgetOffer } from '../src/inventory/maintenance.js';
import { ValuationInputs } from '../src/valuation/inputs.js';
import { at, proof, receipt, quote, run, sources } from './valuation-fixture.js';

test('the dated feed preserves original quotes and reciprocals without relabeling fallback data', () => {
  const feed = { result: 'success', provider: 'https://www.exchangerate-api.com', base_code: 'USD', time_last_update_unix: at / 1000, rates: { USD: 1, CAD: 1.25, EUR: -1, XXX: 1 } };
  assert.deepEqual(publishedRates(feed, at), [
    { from: 'USD', to: 'CAD', asOf: at, source: 'open.er-api.com', rate: '1.25' },
    { from: 'CAD', to: 'USD', asOf: at, source: 'open.er-api.com.inverse', rate: '0.800000000000' },
  ]);
  assert.deepEqual(publishedRates(feed, at - 1), []);
  assert.deepEqual(publishedRates({ ...feed, base_code: 'EUR' }, at), []);
  assert.deepEqual(publishedRates({ ...feed, time_last_update_unix: undefined }, at), []);
});

test('durable valuation evidence is immutable, scoped, atomic and erased with its observation', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-prices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'inventory.sqlite');
  const ledger = new Ledger(file, sources);
  const fx = { from: 'CAD', to: 'USD', asOf: at, source: 'official', rate: '0.80' };
  const sale = { observationId: 1, amount: 96, currency: 'USD', verified: true as const, soldMs: at + 1, source: 'receipt.271', proof: { ...proof, paidMinor: 10300 } };
  const evidence = { rates: [fx], quotes: [quote(1)], sales: [sale] };
  try {
    ledger.record(run('one'));
    const store = ledger.valuations;
    assert.deepEqual(store.record(evidence, at + 500, receipt), { rates: 1, quotes: 1, sales: 1 });
    assert.deepEqual(store.record(evidence, at + 500, receipt), { rates: 0, quotes: 0, sales: 0 });
    assert.throws(() => store.record({ sales: [{ ...sale, verified: false as true }] }, at + 500, receipt));
    assert.throws(() => store.record({ sales: [{ ...sale, amount: 39 }] }, at + 500, receipt));
    assert.throws(() => store.record({ quotes: [quote(1, { currency: 'CAD' })] }));
    assert.throws(() => store.record({ quotes: [quote(1, { kind: 'bid' })] }));
    assert.throws(() => store.record({ quotes: [quote(2)] }));
    assert.throws(() => store.record({ rates: [{ ...fx, asOf: at - 1 }], quotes: [quote(1, { tax: 0 })] }));
    assert.equal(store.rate('CAD', 'USD', at - 1), null);
    assert.throws(() => store.record({ rates: [{ ...fx, rate: '1' }] }));
    assert.equal(ledger.history(1).items[0]!.data.price.amount, 125);
  } finally { ledger.close(); }
  const db = openDatabase(file);
  try {
    const store = new ValuationInputs(db);
    assert.deepEqual(store.rate('CAD', 'USD', at + 5), fx);
    assert.deepEqual(store.quote(1, 'ask', 'US-MO', 1), quote(1));
    assert.equal(store.quote(1, 'ask', 'US', 1), null);
    assert.equal(store.quote(1, 'ask', 'US-MO', 2), null);
    forgetOffer(db, 1, 1, () => {});
    assert.equal(store.quote(1, 'ask', 'US-MO', 1), null);
    assert.equal(db.prepare('SELECT * FROM valuation_sales_v1').get(), undefined);
    assert.equal(db.prepare('SELECT * FROM valuation_settlements_v1').get(), undefined);
    assert.deepEqual(store.rate('CAD', 'USD', at), fx);
  } finally { db.close(); }
});

test('a complete dated publication commits atomically and conflicting replays never change its scope', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  const store = ledger.valuations;
  const feed = { result: 'success', provider: 'https://www.exchangerate-api.com', base_code: 'USD',
    time_last_update_unix: at / 1000, rates: { USD: 1, CAD: 1.25, EUR: 0.85 } };
  const rows = publishedRates(feed, at);
  assert.equal(rows.length, 4);
  store.record({ rates: [rows[0]!] }, at);
  assert.equal(store.liveFx(at), null); // Importing the same source name is insufficient.
  assert.equal(store.recordPublication(rows, at).rates, 3);
  assert.equal(store.recordPublication([...rows].reverse(), at).rates, 0);
  assert.throws(() => store.recordPublication(rows.slice(0, 2), at));
  const changed = publishedRates({ ...feed, rates: { USD: 1, JPY: 150, CAD: 7 } }, at);
  assert.throws(() => store.recordPublication(changed, at));
  assert.equal(store.rate('USD', 'JPY', at), null);
  assert.deepEqual(store.liveFx(at)?.rates, feed.rates);
  assert.equal(store.liveFx(at - 1), null);
  assert.equal(store.liveFx(at + 72 * 3600_000 + 1), null);
});
