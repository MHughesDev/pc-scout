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
