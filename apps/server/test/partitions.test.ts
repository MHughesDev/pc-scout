import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../src/inventory/database.js';
import { exportPeriods } from '../src/inventory/partitions/index.js';

const day = 86_400_000;
function fixture(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'shadow-'));
  const db = openDatabase(':memory:');
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  db.exec("INSERT INTO offers(id,provider,external_id,first_ms,last_ms) VALUES(1,'synthetic','fixture',1,999999999)");
  const add = (id: number, at: number) => {
    db.prepare("INSERT INTO runs VALUES(?,?,?,'completed','part',1)").run('run-'+id,at,at);
    db.prepare(`INSERT INTO observations(id, offer_id, run_id, observed_ms, title, kind, format, amount, currency, snapshot)
      VALUES(?,1,?,?,'fixture','part','fixed',?,'USD',?)`).run(id,'run-'+id,at,id,JSON.stringify({ price: id }));
  };
  [day-1,day,day,day+1,2*day].forEach((at,i) => add(i+1,at));
  db.exec('UPDATE offers SET latest=5');
  return { db, root, add, folder: join(root, 'first') };
}
test('closed UTC partitions exclude active day and require a fresh destination', t => {
  const { db, folder } = fixture(t);
  const { parts } = exportPeriods(db, folder, 2*day);
  assert.deepEqual(parts.map(p => p.rows), [3,1]);
  assert.throws(() => exportPeriods(db, folder, 2*day));
  assert.equal(db.prepare('SELECT count(*) n FROM observations').get()?.n, 5);
});

import { shadowHistory } from '../src/inventory/partitions/index.js';

test('merge active, closed and tied UTC boundaries, reject missing periods even for short reads', t => {
  const { db, folder } = fixture(t);
  const { receipt } = exportPeriods(db, folder, 2*day);
  const first = shadowHistory(db, folder, receipt, 1, 3);
  assert.deepEqual(first.items.map(p => p.id), [5,4,3]);
  const tail = shadowHistory(db, folder, receipt, 1, 3, first.next);
  assert.deepEqual(tail.items.map(p => p.id), [2,1]);
  assert.equal(tail.next, undefined);
  assert.throws(() => shadowHistory(db, folder, receipt, 2, 3, first.next));
  unlinkSync(join(folder,'0.sqlite'));
  assert.throws(() => shadowHistory(db, folder, receipt, 1, 1));
});
