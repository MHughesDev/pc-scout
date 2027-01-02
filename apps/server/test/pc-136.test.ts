import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
import { at, quote, run, sources } from './valuation-fixture.js';

const q = { currency: 'USD', destination: 'US-MO', quantity: 1, from: at, through: at + 10000 };
test('PC-136 exact totals and winner use complete cohorts before the first page', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('first', { price: 100 }));
  db.valuations.record({ quotes: [quote(1)] }, at + 100);
  for (let i = 1; i <= 2000; i++) {
    db.record(run('r' + i, { externalId: 'repeat', price: 200 }, at + i));
    if (i >= 1998) {
      const result = db.compare(1, q)!;
      assert.equal(result.blocked, null);
      assert.equal(result.events, i + 1);
      assert.equal(result.evidenceCount, i + 1);
      assert.equal(result.groups[0]?.item.count, 2);
      assert.equal(result.groups[0]?.item.median, 15000);
      assert.equal(result.groups[0]?.item.excluded.duplicates, i - 1);
      assert.equal(result.points.length, 100);
      assert.equal(result.points.some(p => p.offerId === 1), false);
      assert.equal(result.cheapest?.offerId, 1);
    }
  }
});
