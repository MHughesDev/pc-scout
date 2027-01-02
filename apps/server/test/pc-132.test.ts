import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/inventory/ledger.js';
import { previewCorrection, type Correction } from '../src/inventory/corrections.js';
import { run, sources, at } from './valuation-fixture.js';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'correction-')), file = join(dir, 'db');
  const ledger = new Ledger(file, sources), db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys=ON');
  t.after(() => { db.close(); ledger.close(); rmSync(dir, { recursive: true }); });
  ledger.record(run('a'));
  ledger.record(run('b', { price: 105 }));
  ledger.record(run('c', { title: 'DDR5 4x8GB UDIMM Rev 1.0' }));
  return { db, ledger, dir };
}

const split: Correction = { offers: [2], target: 'split' };
const transfer: Correction = { target: 'split', offers: [1, 2], transfer: { kind: 'gtin', from: 1 } };
test('preview pins active keys, decisions, latest observations and all affected attestations', t => {
  const { db, ledger } = setup(t);
  const before = previewCorrection(db, split);
  assert.deepEqual(before.affected, [{ product: 1, activeKeys: 1, offers: 2, heldClaims: 0 }]);
  assert.deepEqual(previewCorrection(db, { ...transfer, offers: [1] }).blocked, ['unselected_members']);
  assert.deepEqual(previewCorrection(db, { target: 1, offers: [3] }).blocked, ['conflicting_target']);
  assert.throws(() => previewCorrection(db, { ...split, offers: [1, 1] }));
  ledger.catalog.specs.attest(1, { field: 'memory.totalGB', value: 32, confidence: 1, verifiedMs: at,
    source: 'https://maker.example/item', license: 'synthetic' });
  const after = previewCorrection(db, split);
  assert.notEqual(after.pin, before.pin);
  assert.equal(after.affected[0]?.heldClaims, 1);
  assert.equal(ledger.catalog.members(1).length, 2);
});

import { applyCorrection } from '../src/inventory/corrections.js';
test('changed observations or manual corrections invalidate approval and replay', t => {
  const { db, ledger } = setup(t);
  const old = previewCorrection(db, split);
  ledger.record(run('next', { externalId: 'b', price: 98 }, at + 100));
  assert.throws(() => applyCorrection(db, split, old.pin), /Stale/);
  const current = previewCorrection(db, split);
  ledger.catalog.correct(2, current.offers[0]!.decision, 1);
  assert.throws(() => applyCorrection(db, split, current.pin), /Stale/);
  assert.throws(() => applyCorrection(db, split, previewCorrection(db, split).pin), /Blocked/);
  const allowed = { ...split, includeManual: true };
  const pin = previewCorrection(db, allowed).pin;
  const result = applyCorrection(db, allowed, pin);
  assert.equal(result.product, 2);
  assert.throws(() => applyCorrection(db, allowed, pin), /Stale/);
  assert.equal(ledger.history(2).items.length, 2);
});

test('interrupted alias transfer rolls back the full batch, then explicit inverse restores membership and keys', t => {
  const { db, ledger } = setup(t);
  const pin = previewCorrection(db, transfer).pin;
  db.exec("CREATE TRIGGER abort_batch BEFORE INSERT ON product_decisions WHEN NEW.offer_id=2 BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(() => applyCorrection(db, transfer, pin), /interrupted/);
  assert.deepEqual(ledger.catalog.products().map(p => p.offers), [2]);
  assert.equal(previewCorrection(db, transfer).pin, pin);
  db.exec('DROP TRIGGER abort_batch');
  const result = applyCorrection(db, transfer, pin);
  assert.deepEqual(result.after, [{ product: 1, activeKeys: 0, offers: 0 }, { product: 2, activeKeys: 1, offers: 2 }]);
  const inverse: Correction = { offers: [1, 2], target: 1, transfer: { kind: 'gtin', from: 2 }, includeManual: true };
  applyCorrection(db, inverse, previewCorrection(db, inverse).pin);
  assert.equal(ledger.catalog.members(1).length, 2);
  assert.equal(db.prepare('SELECT product_id FROM product_keys').get()!.product_id, 1);
  assert.deepEqual(ledger.catalog.decisions(1).map(d => d.productId), [1, 2, 1]);
});
