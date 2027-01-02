import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { sampleCheckpoint } from '../src/inventory/wal.js';

test('passive checkpoint reports a pinned snapshot and resumes after drain', t => {
  const root = mkdtempSync(join(tmpdir(), 'wal-'));
  const path = join(root, 'trial');
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE sample(n); INSERT INTO sample VALUES(1)');
  const reader = new DatabaseSync(path, { readOnly: true });
  t.after(() => { reader.close(); db.close(); rmSync(root, { recursive: true, force: true }); });
  reader.exec('BEGIN; SELECT n FROM sample');
  for (let i = 0; i < 8; i++) db.exec('UPDATE sample SET n=n+1');
  assert.equal(sampleCheckpoint(db).blocked, true);
  const limit = { ...readPolicy({}), wal: 1, reserve: 1 };
  assert.throws(() => admitReader(db, limit), /WAL/);
  assert.equal(reader.prepare('SELECT n FROM sample').get()?.n, 1);
  reader.exec('ROLLBACK');
  assert.equal(sampleCheckpoint(db).blocked, false);
  assert.doesNotThrow(() => admitReader(db, limit));
  assert.equal(reader.prepare('SELECT n FROM sample').get()?.n, 9);
});

import { readPolicy, admitReader, watchReader } from '../src/inventory/wal.js';

test('reader policy defers under disk pressure and stops an overlong worker', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  assert.throws(() => readPolicy({ PC_SCOUT_READ_WAL_BYTES: 'oops' }));
  const limits = readPolicy({ PC_SCOUT_READ_MAX_MS: '10' });
  assert.throws(() => admitReader(db, { ...limits, reserve: Number.MAX_SAFE_INTEGER }), /reserve/);
  await new Promise<void>(resolve => watchReader(db, limits, resolve));
});
