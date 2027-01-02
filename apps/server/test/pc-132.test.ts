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

import { decisionAt } from '../src/inventory/corrections.js';
import { forgetOffer } from '../src/inventory/maintenance.js';

test('a split recomputes market scope, holds references and preserves each offer through restore and erasure', t => {
  const { db, ledger, dir } = setup(t);
  const query = { from: at - 1, through: at + 99, destination: 'US', quantity: 1, currency: 'USD' };
  const counts = () => ledger.compare(1, query)!.points.map(p => p.offerId).sort();
  assert.deepEqual(counts(), [1, 2]);
  assert.equal(ledger.catalog.referenceSubject(2)!.automatic, true);
  const before = previewCorrection(db, split);
  assert.equal(before.impact.changedComparisons, 1);
  assert.equal(before.impact.referencesHeld, 1);
  const result = applyCorrection(db, split, before.pin);
  const { previous, decision } = result.decisions[0]!;
  assert.equal(decisionAt(db, 2, previous)?.product_id, 1);
  assert.equal(decisionAt(db, 2, decision)?.product_id, 2);
  assert.equal(ledger.catalog.referenceSubject(2)!.automatic, false);
  assert.deepEqual(counts(), [1]);
  assert.equal(ledger.history(2).items[0]!.data.price.amount, 105);
  const file = join(dir, 'restore');
  db.prepare('VACUUM INTO ?').run(file);
  const restored = new DatabaseSync(file);
  try {
    assert.deepEqual(decisionAt(restored, 2, decision), decisionAt(db, 2, decision));
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { restored.close(); }
  forgetOffer(db, 2, 2, () => {});
  assert.equal(decisionAt(db, 2, previous), null);
  assert.equal(decisionAt(db, 2, decision), null);
  assert.throws(() => previewCorrection(db, split), /unavailable/);
  assert.equal(ledger.history(1).items[0]!.data.price.amount, 125);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a changed watch invalidates approval and resets only incompatible comparison baselines', t => {
  const { db, ledger } = setup(t);
  const stale = previewCorrection(db, split);
  ledger.record(run('next', { externalId: 'b', title: 'DDR5 2x16GB UDIMM Rev 1.0', price: 95, url: 'https://shop.merchant.org/item/b' }, at + 10));
  db.exec(`
    INSERT INTO saved_searches(id,owner,revision,format,name,query,interval_min,enabled,status)
      VALUES('watch','local',1,1,'test','{}',60,0,'paused');
    INSERT INTO alert_rules VALUES('watch',1,'{}');
    INSERT INTO alert_watch VALUES('watch',2,2,100,'verified_active',1);
  `);
  assert.throws(() => applyCorrection(db, split, stale.pin), /Stale/);
  const current = previewCorrection(db, split);
  assert.equal(current.impact.resetBaselines, 0);
  db.exec("UPDATE observations SET snapshot=json_set(snapshot,'$.title','Old revision') WHERE id=2");
  const changed = previewCorrection(db, split);
  assert.equal(changed.impact.resetBaselines, 1);
  assert.throws(() => applyCorrection(db, split, current.pin), /Stale/);
  applyCorrection(db, split, changed.pin);
  const watch = db.prepare('SELECT sample_id, matched FROM alert_watch').get()!;
  assert.deepEqual([watch.sample_id, watch.matched], [null, 1]);
  assert.equal(ledger.alerts.page().items.length, 0);
});

test('an incomplete product cannot bridge contradictory MPNs in a batch, split or sequential approvals', t => {
  const { db, ledger } = setup(t);
  for (const mpn of ['KIT-123','KIT-456']) ledger.record(run(mpn, {
    identifiers: { upc: '036000291452', mpn }, structured: { brand: 'Maker' },
  }));
  for (const input of [
    { offers: [4,5], target: 1 }, { offers: [1,4,5], target: 'split' }, { offers: [4], target: 1 },
  ] as Correction[]) {
    const preview = previewCorrection(db, input);
    assert.deepEqual(preview.blocked, ['conflicting_target']);
    assert.throws(() => applyCorrection(db, input, preview.pin), /Blocked/);
  }
  assert.equal(ledger.catalog.members(1).length, 2);
  assert.equal(ledger.catalog.review().length, 3);
});

test('an approval is bound to the selected seller record after divergent restores reuse local IDs', t => {
  const { db, ledger, dir } = setup(t);
  const file = join(dir, 'restored');
  db.prepare('VACUUM INTO ?').run(file);
  const branch = new Ledger(file, sources), other = new DatabaseSync(file);
  t.after(() => { other.close(); branch.close(); });
  ledger.record(run('original'));
  branch.record(run('another'));
  const input: Correction = { offers: [4], target: 'split' };
  const approved = previewCorrection(db, input);
  assert.throws(() => applyCorrection(other, input, approved.pin), /Stale/);
  assert.equal(branch.catalog.products().length, 1);
});

import { publish, preview } from '../src/components/claims/store.js';
import { header } from '../src/components/claims/stage.js';
import type { Scope } from '../src/components/claims/scope.js';
import { review } from '../src/inventory/claim-review.js';
import { Specifications } from '../src/inventory/specifications.js';

test('reviewed claims stay deferred across splits, undo and divergent restores with reused decision IDs', t => {
  const dir = mkdtempSync(join(tmpdir(), 'claims-bridge-')), file = join(dir, 'db');
  const ledger = new Ledger(file, sources), db = new DatabaseSync(file);
  t.after(() => { db.close(); ledger.close(); rmSync(dir, { recursive: true }); });
  for (const id of ['a','b','c','d']) ledger.record(run(id, {
    title: 'DDR5 2x16GB UDIMM Rev A', identifiers: { mpn: 'KIT-01' }, structured: { brand: 'Example' },
  }));
  const scope: Scope = { maker: 'Example', category: 'memory', source: 'https://maker.example/spec', edition: '1',
    license: 'generated', attribution: 'Example', approvedMs: 1, observedMs: 1, expiresMs: 200,
    uses: ['compatibility','local-review'], fields: ['memory.ecc'], parts: [{ revision: 'A', mpn: 'KIT-01', section: 'kit' }] };
  const tsv = [header,'KIT-01\tA\tkit\tmemory.ecc\tfalse\t\tP1'].join('\n');
  publish(dir, scope, tsv, 5, preview(dir, scope, tsv, 5));
  const input = { productId: 1, condition: 'P1', host: [] };
  const read = (database: DatabaseSync, productId = 1) =>
    review(database, new Specifications(database), dir, { ...input, productId }, 10);
  const select = (productId: number) => review(db, ledger.catalog.specs, dir, { ...input, productId,
    change: { token: read(db, productId).token, selected: [1] } }, 10);
  assert.equal(select(1).rows[0]!.selected, true);
  const restore = join(dir, 'restore');
  db.prepare('VACUUM INTO ?').run(restore);
  const split: Correction = { offers: [2,3], target: 'split' };
  applyCorrection(db, split, previewCorrection(db, split).pin);
  assert.equal(read(db).stale, true);
  assert.equal(read(db).rows[0]!.selected, false);
  assert.equal(read(db,2).rows[0]!.selected, false);
  assert.equal(select(2).rows[0]!.selected, true);
  const undo: Correction = { offers: [2,3], target: 1, includeManual: true };
  applyCorrection(db, undo, previewCorrection(db, undo).pin);
  assert.equal(read(db).stale, true);
  assert.throws(() => read(db,2), /unresolved-links/);
  const other = new DatabaseSync(restore);
  try {
    const alternate: Correction = { offers: [2,4], target: 'split' };
    applyCorrection(other, alternate, previewCorrection(other, alternate).pin);
    assert.equal(read(other,2).stale, true);
    assert.equal(read(other,2).rows[0]!.selected, false);
  } finally { other.close(); }
});

test('changed attestation evidence with reused row IDs also invalidates approval', t => {
  const { db, ledger, dir } = setup(t);
  const file = join(dir, 'other');
  db.prepare('VACUUM INTO ?').run(file);
  const other = new DatabaseSync(file);
  try {
    const claim = { field: 'memory.totalGB', confidence: 1, verifiedMs: at,
      source: 'https://maker.example/item', license: 'synthetic' };
    ledger.catalog.specs.attest(1, { ...claim, value: 32 });
    new Specifications(other).attest(1, { ...claim, value: 16 });
    const preview = previewCorrection(db, split);
    assert.equal(preview.affected[0]!.heldClaims, 1);
    assert.throws(() => applyCorrection(other, split, preview.pin), /Stale/);
  } finally { other.close(); }
});
