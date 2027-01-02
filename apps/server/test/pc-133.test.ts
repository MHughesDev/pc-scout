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
