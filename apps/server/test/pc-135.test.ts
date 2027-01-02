import assert from 'node:assert/strict';
import test from 'node:test';
import { ecb, edition } from '../src/valuation/historical-fx/edition.js';

test('PC-135 preserves the original ECB edition, metadata and capture boundary', () => {
  const xml = edition();
  assert.match(xml, /<gesmes:name>European Central Bank<\/gesmes:name>/);
  assert.equal((xml.match(/<Cube time=/g) ?? []).length, 63);
  assert.equal(ecb.base, 'EUR');
  assert.ok(Date.parse(ecb.captured) > Date.parse(ecb.lastModified));
});

import { parsePublication, stage, type Rate } from '../src/valuation/historical-fx/rates.js';
const real = () => parsePublication(edition(), ecb.digest, Date.parse(ecb.captured));
test('PC-135 authentic publication accounts for every pair-day and rejects unsupported XML or rates', () => {
  const data = real();
  assert.deepEqual([data.rows.length, data.pairDays, data.duplicates, data.revisions], [1827, 1827, 0, 0]);
  assert.equal(new Set(data.rows.map(r => r.to)).size, 29);
  assert.equal(stage(data.rows.concat(data.rows)).duplicates, 1827);
  const xml = edition();
  for (const bad of [xml + 'extra', xml.replace('USD', 'EUR'), xml.replace('1.0585', '0'),
    xml.replace('USD', 'ZZZ'), xml.replace('2026-12-31', '2026-02-29'), xml.replace('1.0585', '&value;')]) {
    assert.throws(() => parsePublication(bad, ecb.digest, Date.parse(ecb.captured)));
  }
});

const availableMs = Date.parse('2026-02-06T16:07Z');
const row: Rate = { from: 'EUR', to: 'USD', day: '2026-02-06', availableMs, rate: '1.2500', edition: 'synthetic' };
const revision = { ...row, availableMs: availableMs + 1000, rate: '1.3000', edition: 'later' };
test('PC-135 preserves publication precision and requires unambiguous revision clocks', () => {
  const data = stage([revision, row]);
  assert.equal(data.revisions, 1);
  assert.equal(data.rows[0]?.rate, '1.2500');
  assert.throws(() => stage([row, { ...revision, availableMs }]));
  assert.throws(() => stage([row, { ...revision, edition: row.edition }]));
});

import { historicalRate, matchedMovement, bundledRate } from '../src/valuation/historical-fx/comparison.js';
const age = 72 * 3600000;
test('PC-135 enforces publication lag, revision windows, weekend age and explicit inverse pairs', () => {
  const rows = stage([row, revision]).rows;
  const lookup = (at: number) => historicalRate(rows, 'EUR', 'USD', at, age);
  assert.equal(lookup(availableMs - 1), null);
  assert.equal(lookup(availableMs)?.rate, row.rate);
  assert.equal(lookup(availableMs + 1000)?.rate, revision.rate);
  assert.equal(lookup(Date.parse('2026-02-08T12:00Z'))?.reference.day, row.day);
  assert.equal(lookup(Date.parse('2026-02-09T00:01Z')), null);
  assert.equal(historicalRate(rows, 'USD', 'EUR', availableMs, age)?.rate, '0.800000000000');
  assert.equal(historicalRate(rows, 'USD', 'GBP', availableMs, age), null);
  const capture = Date.parse(ecb.captured);
  assert.equal(bundledRate('EUR', 'USD', capture - 1, age), null);
  assert.equal(bundledRate('EUR', 'USD', capture, age)?.rate, '1.0585');
  assert.equal(bundledRate('EUR', 'USD', capture + age, age), null);
});
test('PC-135 matched movement separates FX in yen without assigning fractional yen', () => {
  const rows = stage([{ ...row, to: 'JPY', rate: '150.00' }, { ...revision, to: 'JPY', rate: '151.00' }]).rows;
  const a = { offer: 'A', currency: 'EUR', basis: 'ask', at: availableMs, amount: 10 };
  const b = { ...a, at: availableMs + 1000, amount: 12 };
  const change = matchedMovement(rows, a, b, 'JPY', age)!;
  assert.deepEqual([change.nativeChangeMinor, change.convertedChangeMinor, change.atConstantRateMinor,
    change.currencyEffectMinor], [200, 312, 300, 12]);
  assert.equal(matchedMovement(rows, a, { ...b, offer: 'B' }, 'JPY', age), null);
});
