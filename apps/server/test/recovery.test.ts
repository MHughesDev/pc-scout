import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-recovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.sqlite');
  openDatabase(file).close();
  return file;
}

function run(id: string): CollectionRun {
  return {
    id, mode: 'live', kind: 'part', startedMs: 1, finishedMs: 2, outcome: 'completed',
    providers: [], batches: new Map(),
  };
}

test('a writer exiting mid-transaction preserves committed WAL data and allows an idempotent retry', (t) => {
  const file = fixture(t);
  // Exit without COMMIT, ROLLBACK or close. Force dirty pages out of the small cache first.
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA cache_size=5');
    const insert = db.prepare("INSERT INTO runs(id,started_ms,finished_ms,outcome,kind,parser_version) VALUES(?,1,2,'completed','part',3)");
    insert.run('durable');
    db.exec('BEGIN IMMEDIATE');
    insert.run('interrupted');
    for (let i = 0; i < 2000; i++) insert.run('partial-' + i);
    process.exit(74);
  `, file], { encoding: 'utf8', timeout: 15000 });
  assert.ifError(child.error);
  assert.equal(child.status, 74, child.stderr);
  const ledger = new Ledger(file, new Set());
  try {
    assert.equal(ledger.summary()?.runs, 1);
    assert.equal(ledger.record(run('durable')).status, 'replay');
    assert.equal(ledger.record(run('interrupted')).status, 'stored');
    assert.equal(ledger.record(run('interrupted')).status, 'replay');
  } finally { ledger.close(); }
  const check = openDatabase(file);
  try {
    assert.equal(check.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.deepEqual(check.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(check.prepare('SELECT count(*) AS n FROM runs').get()?.n, 2);
  } finally { check.close(); }
});

test('competing writers fail cleanly while WAL readers retain a consistent snapshot', (t) => {
  const file = fixture(t);
  const ledger = new Ledger(file, new Set());
  const other = openDatabase(file);
  try {
    ledger.record(run('first'));
    other.exec('BEGIN IMMEDIATE');
    other.exec("UPDATE runs SET outcome='error' WHERE id='first'");
    assert.equal(ledger.recentRuns()[0]?.outcome, 'completed');
    assert.throws(() => ledger.record(run('retry')), /locked|busy/i);
    assert.equal(ledger.summary()?.runs, 1);
    other.exec('ROLLBACK');

    other.exec('BEGIN');
    const count = () => other.prepare('SELECT count(*) AS n FROM runs').get()?.n;
    assert.equal(count(), 1);
    assert.equal(ledger.record(run('retry')).status, 'stored');
    assert.equal(count(), 1);
    other.exec('COMMIT');
    assert.equal(count(), 2);
    assert.equal(ledger.record(run('retry')).status, 'replay');
  } finally { other.close(); ledger.close(); }
});
