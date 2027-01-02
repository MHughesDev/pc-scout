import { openDatabase } from '../src/inventory/database.js';
import { EvidenceStore, ValuationBudget } from '../src/valuation/evidence-store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StaleValuation } from '../src/valuation/report.js';
import Fastify from 'fastify';
import { registerInventory } from '../src/inventory/routes.js';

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

test('PC-136 replays evidence in order, expires interrupted cursors and rejects concurrent corrections', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc136-'));
  const file = join(folder, 'check.sqlite');
  const db = new Ledger(file, sources);
  const live = new Ledger(file, sources);
  const http = Fastify();
  registerInventory(http, db);
  t.after(async () => { await http.close(); live.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });
  for (let i = 0; i < 201; i++) db.record(run('v' + i, { price: i + 1 }, at + i));
  const first = db.compare(1, q)!;
  const second = db.compare(1, { ...q, cursor: first.nextCursor! })!;
  const third = db.compare(1, { ...q, cursor: second.nextCursor! })!;
  assert.equal(third.nextCursor, null);
  assert.equal(new Set([...first.points, ...second.points, ...third.points].map(p => p.id)).size, 201);
  assert.deepEqual(second.groups, first.groups);
  assert.deepEqual(db.compare(1, { ...q, cursor: second.previousCursor! }), first);
  assert.deepEqual(second, db.compare(1, { ...q, cursor: first.nextCursor! }));
  assert.throws(() => db.compare(1, { ...q, quantity: 2, cursor: second.nextCursor! }), StaleValuation);
  const current = db.compare(1, q)!;
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 120001);
  assert.throws(() => db.compare(1, { ...q, cursor: current.nextCursor! }), StaleValuation);
  clock.mock.restore();
  const url = '/api/inventory/1/valuation?' + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]));
  const response = await http.inject(url);
  assert.equal(response.statusCode, 200);
  const continuation = url + '&cursor=' + response.json().nextCursor;
  assert.equal((await http.inject(continuation)).json().offset, 100);
  live.catalog.correct(2, live.catalog.decisions(2)[0]!.decisionId, null);
  const stale = await http.inject(continuation);
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().cheapest, undefined);
  assert.equal(db.compare(1, q)?.evidenceCount, 200);
});

test('PC-136 interruption after a qualifying offer does not expose partial results', async t => {
  const db = new Ledger(':memory:', sources);
  const http = Fastify();
  registerInventory(http, db);
  t.after(async () => { await http.close(); db.close(); });
  db.record(run('ok', { price: 100 }));
  db.record(run('later', { price: 110 }));
  db.valuations.record({ quotes: [quote(1), quote(2)] }, at + 100);
  const url = '/api/inventory/1/valuation?' + new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]));
  const add = EvidenceStore.prototype.add;
  const fail = t.mock.method(EvidenceStore.prototype, 'add', function (this: EvidenceStore, ...args: Parameters<typeof add>) {
    if (this.count) throw new ValuationBudget();
    add.apply(this, args);
  });
  const interrupted = await http.inject(url);
  assert.equal(interrupted.statusCode, 422);
  assert.deepEqual(Object.keys(interrupted.json()), ['error']);
  fail.mock.restore();
  const response = await http.inject(url);
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().cheapest.offerId, 1);
  assert.equal(response.json().events, 2);
});

test('PC-136 a dated reference cannot use evidence observed after the comparison cutoff', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('anchor'));
  db.record(run('future', { price: 140 }, at + 7000));
  db.valuations.record({ references: [{ observationId: 2, kind: 'estimate', basis: 'estimated_unit',
    quantity: 1, asOf: at + 100, currency: 'USD', unitAmount: 95, source: 'synthetic.estimate' }] }, q.through);
  const before = db.compare(1, { ...q, through: at + 500 })!;
  assert.equal(before.excluded['reference observation after cutoff'], 1);
  assert.equal(before.points.some(p => p.kind === 'estimate'), false);
  assert.equal(db.compare(1, q)?.points.find(p => p.kind === 'estimate')?.original.amount, 95);
});

test('PC-136 repeated snapshots keep each quote, price, decision and variant independent', t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc136-repeats-'));
  const file = join(folder, 'check.sqlite');
  const db = new Ledger(file, sources);
  const raw = openDatabase(file);
  t.after(() => { raw.close(); db.close(); rmSync(folder, { recursive: true, force: true }); });
  const same = { externalId: 'repeated', url: 'https://shop.merchant.org/identical' };
  for (let i = 1; i <= 5; i++) db.record(run('poll-' + i, same, at + i));
  db.record(run('separate', { ...same, externalId: 'different' }, at + 6));
  db.valuations.record({ quotes: [quote(1), quote(5, { fees: 3 })] }, at + 100);
  assert.equal(raw.prepare('SELECT count(DISTINCT snapshot) AS n FROM observations').get()?.n, 1);
  const result = db.compare(1, q)!;
  assert.equal(result.events, 6);
  assert.equal(result.cheapest?.observationId, 5);
  assert.equal(result.cheapest?.conversion.totalMinor, 13500);
  assert.equal(result.points.find(p => p.observationId === 1)?.ineligible, 'superseded');
  assert.equal(result.points.find(p => p.observationId === 2)?.chargeSource, null);

  // Simulate a corrupt amount, a changed prior variant and a second decision
  // with incompatible identity evidence despite byte-identical offer data.
  raw.exec(`UPDATE observations SET amount=99 WHERE id=2;
    UPDATE observations SET snapshot=json_set(snapshot,'$.title','DDR5 2x16GB UDIMM Rev 3.0') WHERE id=3;
    UPDATE product_decisions SET evidence=json_set(evidence,'$.identity.mpn','PART-456') WHERE active=1 AND offer_id=2`);
  const changed = db.compare(1, q)!;
  assert.equal(changed.excluded['corrupt observation'], 1);
  assert.equal(changed.excluded['different identity'], 2);
  assert.deepEqual(changed.points.map(p => p.observationId), [5, 4, 1]);
  assert.equal(changed.cheapest?.observationId, 5);
});
