import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { stageStatement, type Statement } from '../src/valuation/statements.js';
import { at, proof, receipt, run, sources } from './valuation-fixture.js';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc133-'));
  const path = join(dir, 'inventory');
  const book = new Ledger(path, sources);
  book.record(run('one'));
  book.record(run('two'));
  book.record(run('lot', { isLot: true }));
  const db = openDatabase(path);
  t.after(() => { db.close(); book.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, path, book, db };
}
const first: Statement = {
  order: 'o1', edition: 'v1', previous: null, action: 'settled', currency: 'USD',
  soldMs: at + 1, settledMs: at + 2, knownMs: at + 3, verified: true, sha256: proof.sha256,
  paidMinor: 30500, unallocatedMinor: 0, lines: [
    { key: 'a', observationId: 1, quantity: 2, unitMinor: 10000, chargesMinor: 500 },
    { key: 'b', observationId: 2, quantity: 1, unitMinor: 10000, chargesMinor: 0 },
  ],
};
test('PC-133 requires dated, reconciled, redacted evidence tied to each observation', t => {
  const { db } = setup(t);
  stageStatement(db, first, at + 4);
  for (const patch of [{ paidMinor: 30501 }, { address: 'personal' }, { verified: false }, { knownMs: at + 8 },
    { currency: 'CAD' }, { lines: [first.lines[0], first.lines[0]] },
    { lines: [{ ...first.lines[0], observationId: 3 }, first.lines[1]] }]) {
    assert.throws(() => stageStatement(db, { ...first, ...patch } as Statement, at + 4));
  }
});

import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { forgetOffer } from '../src/inventory/maintenance.js';
import { installed } from '../src/valuation/statements.js';

const document = (n: string) => Buffer.from('synthetic document ' + n);
const digest = (n: string) => createHash('sha256').update(document(n)).digest('hex');
const refund: Statement = { ...first, edition: 'v2', previous: 'v1', action: 'refund', knownMs: at + 8,
  settledMs: at + 7, sha256: digest('refund'), lines: [{ ...first.lines[0]!, quantity: 1 }, first.lines[1]!], paidMinor: 20500 };
test('PC-133 one document per immutable revision, atomic conflict, backup and complete order erasure', t => {
  const { dir, path, book, db } = setup(t);
  const save = (statements: Statement[], reader = (id: string) => id === first.sha256 ? receipt() : document('refund')) =>
    book.valuations.record({ statements }, at + 10, reader).statements!;
  assert.equal(installed(db), false);
  assert.throws(() => save([first, { ...refund, previous: 'different' }]));
  assert.equal(installed(db), false);
  assert.throws(() => save([first], () => document('wrong')));
  assert.deepEqual(save([first, first, refund]), { added: 2, lines: 4, replayed: 1 });
  assert.deepEqual(save([refund, first]), { added: 0, lines: 0, replayed: 2 });
  assert.throws(() => save([{ ...first, order: 'duplicate' }]));
  assert.throws(() => book.valuations.record({ sales: [{ observationId: 1, amount: 85, currency: 'USD',
    verified: true, source: 'one', soldMs: at + 1, proof }] }, at + 500, receipt));
  const copy = join(dir, 'backup'), restored = join(dir, 'restored');
  const counts = backupInventory(path, copy);
  assert.equal(counts.counts.valuation_order_lines_v1, 4);
  assert.deepEqual(restoreInventory(copy, restored), counts);
  forgetOffer(db, 1, 1, () => {});
  assert.equal(db.prepare('SELECT count(*) AS n FROM valuation_orders_v1').get()?.n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM valuation_order_lines_v1').get()?.n, 0);
});

import { statementSummary } from '../src/valuation/statements.js';
test('PC-133 latest known state withholds unassigned orders, refunds and cancellations', t => {
  const { book, path } = setup(t);
  const correction: Statement = { ...refund, previous: 'v2', edition: 'v3', knownMs: at + 11, action: 'correction',
    sha256: digest('correct'), unallocatedMinor: 50, paidMinor: 20550 };
  const cancel: Statement = { ...refund, previous: 'v3', edition: 'v4', knownMs: at + 14, action: 'cancel',
    sha256: digest('cancel'), paidMinor: 0, lines: refund.lines.map(line => ({ ...line, quantity: 0, chargesMinor: 0 })) };
  const docs = new Map([receipt(), document('refund'), document('correct'), document('cancel')]
    .map(bytes => [createHash('sha256').update(bytes).digest('hex'), bytes]));
  book.valuations.record({ statements: [first, refund, correction, cancel] }, at + 15, id => docs.get(id)!);
  const read = (delta: number) => statementSummary(path, at + delta);
  assert.equal(read(2).orders, 0);
  assert.equal(read(4).currencies.USD?.paidMinor, '30500');
  assert.equal(read(8).currencies.USD?.units, 2);
  assert.equal(read(8).currencies.USD?.paidMinor, '20500');
  assert.equal(read(12).held, 2);
  assert.equal(read(12).currencies.USD?.unassignedMinor, '50');
  assert.equal(read(15).currencies.USD?.units, 0);
  assert.equal(read(15).currencies.USD?.paidMinor, '0');
  assert.equal(read(15).reversals, 2);
});
test('PC-133 original one-line proof reads as one legacy order without reimport', t => {
  const { db, book, path } = setup(t);
  book.valuations.record({ sales: [{ observationId: 1, amount: 85, currency: 'USD',
    verified: true, source: 'one', soldMs: at + 1, proof }] }, at + 500, receipt);
  assert.equal(statementSummary(path, at + 500).legacyOrders, 1);
  assert.equal(installed(db), false);
  assert.throws(() => book.valuations.record({ statements: [first] }, at + 500, receipt));
});
