import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { transaction } from '../src/inventory/database.js';
import { retryWriter } from '../src/saved/retry.js';

test('only a real SQLITE_BUSY at BEGIN is retried, at most three times', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-busy-'));
  const path = join(dir, 'busy.sqlite');
  const a = new DatabaseSync(path), b = new DatabaseSync(path);
  t.after(() => { a.close(); b.close(); rmSync(dir, { force: true, recursive: true }); });
  a.exec('PRAGMA journal_mode=WAL; CREATE TABLE counters(n INTEGER); BEGIN IMMEDIATE');
  b.exec('PRAGMA busy_timeout=0');
  let retries = 0, actions = 0;
  const write = () => transaction(b, () => {
    actions++;
    b.exec('INSERT INTO counters VALUES(1)');
  });
  await assert.rejects(retryWriter(write, () => { retries++; }), /locked|busy/i);
  assert.equal(retries, 3);
  assert.equal(actions, 0);
  await retryWriter(write, () => a.exec('ROLLBACK'));
  assert.equal(actions, 1);
  let failure = 0;
  await assert.rejects(retryWriter(() => transaction(b, () => {
    failure++;
    b.exec('INSERT INTO counters VALUES(2)');
    throw Object.assign(new Error('busy after BEGIN'), { errcode: 5 });
  })), /busy after BEGIN/);
  assert.equal(failure, 1);
  assert.equal(b.prepare('SELECT sum(n) AS n FROM counters').get()!.n, 1);
});

test('a deferred foreign key error at commit is rolled back without rerunning the write', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE parent(id INTEGER PRIMARY KEY);
    CREATE TABLE child(id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)`);
  let count = 0;
  await assert.rejects(retryWriter(() => transaction(db, () => {
    count++;
    db.exec('INSERT INTO child VALUES(1)');
  })), /foreign key/i);
  assert.equal(count, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM child').get()!.n, 0);
});
