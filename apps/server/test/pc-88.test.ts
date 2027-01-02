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
