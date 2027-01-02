import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { openDatabase } from '../src/inventory/database.js';
import { withInventory } from '../src/valuation/audit/database.js';

function paths(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'private-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'secret.sqlite') };
}

test('PC-88 refuses missing databases and never initializes absent extensions or allows writes', t => {
  const { file } = paths(t);
  assert.throws(() => withInventory(file, () => 0), error => !String(error).includes('secret'));
  assert.equal(existsSync(file), false);
  openDatabase(file).close();
  const before = readFileSync(file);
  withInventory(file, (db, extensions) => {
    assert.equal(extensions.includes('valuation_sales_v1'), false);
    assert.throws(() => db.exec('CREATE TABLE accidental(id INTEGER)'), /readonly/);
  });
  assert.deepEqual(readFileSync(file), before);
});

import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { Ledger } from '../src/inventory/ledger.js';
import { auditInventory } from '../src/valuation/audit/reconcile.js';
import { at, proof, receipt, run, sources } from './valuation-fixture.js';
const sale = { observationId: 1, soldMs: at + 200, verified: true as const, amount: 85, currency: 'USD', source: 'private-ref', proof };
function seeded(file: string) {
  const db = new Ledger(file, sources);
  try {
    db.record(run('private-offer'));
    db.valuations.record({ sales: [sale] }, at + 500, receipt);
  } finally { db.close(); }
}

test('PC-88 compares quantity and charges in native minor units on a restored backup', t => {
  const { dir, file } = paths(t);
  seeded(file);
  const backup = join(dir, 'backup'), restored = join(dir, 'restored');
  backupInventory(file, backup);
  restoreInventory(backup, restored);
  const before = readFileSync(restored);
  const summary = auditInventory(restored, at + 500);
  assert.deepEqual(summary.currencies.USD, { orders: 1, units: 1, paidMinor: '9200', completeDelivered: 1, deliveredMinor: '9200' });
  assert.deepEqual(summary, auditInventory(file, at + 500));
  assert.equal(auditInventory(file, at + 300).states.future, 1);
  assert.deepEqual(readFileSync(restored), before);
  const db = openDatabase(restored);
  try {
    const change = db.prepare('UPDATE valuation_settlements_v1 SET settlement=?');
    change.run(JSON.stringify({ ...proof, quantity: 2, paidMinor: 17700, tax: null }));
    assert.deepEqual(auditInventory(restored).currencies.USD, {
      orders: 1, units: 2, paidMinor: '17700', completeDelivered: 0, deliveredMinor: '0',
    });
    change.run(JSON.stringify({ ...proof, quantity: 2 }));
    assert.equal(auditInventory(restored).states.invalidProof, 1);
    db.exec("UPDATE observations SET currency='CAD'");
    assert.equal(auditInventory(restored).states.invalidObservation, 1);
    db.exec('DROP TABLE valuation_settlements_v1');
    const legacy = auditInventory(restored);
    assert.equal(legacy.states.legacy, 1);
    assert.equal(legacy.states.reconciled, 0);
  } finally { db.close(); }
});

test('PC-88 distinguishes empty inventory from installed proof extensions', t => {
  const { file } = paths(t);
  openDatabase(file).close();
  assert.deepEqual(auditInventory(file).tables, { sales: false, proofs: false });
});

import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('PC-88 document linkage stays private and independent of reconciliation', t => {
  const { dir, file } = paths(t);
  seeded(file);
  const path = join(dir, proof.sha256 + '.proof');
  const audit = (budget?: number) => auditInventory(file, at + 500, { directory: dir, budget });
  assert.equal(auditInventory(file).documents.unchecked, 1);
  assert.equal(audit().documents.missing, 1);
  writeFileSync(path, 'different');
  assert.equal(audit().documents.mismatch, 1);
  writeFileSync(path, receipt());
  assert.equal(audit(receipt().length - 1).documents.deferred, 1);
  const result = audit(receipt().length);
  assert.equal(result.documents.linked, 1);
  assert.equal(auditInventory(file, at, { directory: dir }).states.reconciled, 0);
  assert.throws(() => audit(50000001));
  const command = spawnSync(process.execPath, ['--import', 'tsx', 'src/valuation/audit/cli.ts', file, dir], { encoding: 'utf8' });
  assert.equal(command.status, 0);
  assert.deepEqual(JSON.parse(command.stdout).documents, result.documents);
  for (const privateText of [dir, file, 'private-ref', 'private-offer', 'US-MO', proof.sha256, receipt().toString()]) {
    assert.equal(command.stdout.includes(privateText), false);
  }
});
