import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { admitReader, sampleCheckpoint, storagePressure } from '../src/inventory/wal.ts';

const root = mkdtempSync(join(tmpdir(), 'pc-wal-'));
const path = join(root, 'synthetic.sqlite');
const limits = { reserve: 128 * 1024 ** 2, wal: 256 * 1024, deadline: 30_000 };
try {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE observations(id INTEGER PRIMARY KEY, body BLOB)');
  const snapshot = new DatabaseSync(path, { readOnly: true });
  const timings = [];
  const results = [];
  try {
    const start = performance.now();
    const synchronous = db.prepare('PRAGMA synchronous').get().synchronous;
    admitReader(db, limits);
    snapshot.exec('BEGIN; SELECT * FROM observations');
    const append = db.prepare('INSERT INTO observations(body) VALUES(zeroblob(4096))');
    for (let wave = 1; wave <= 8; wave++) {
      const pressure = storagePressure(db);
      assert.ok(pressure.freeBytes >= limits.reserve + 16 * 1024 ** 2 &&
        pressure.walBytes < 16 * 1024 ** 2 && performance.now() - start < limits.deadline);
      const before = performance.now();
      db.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < 128; i++) append.run();
      db.exec('COMMIT');
      timings.push(performance.now() - before);
      const checkpoint = sampleCheckpoint(db);
      assert.ok(checkpoint.blocked);
      assert.throws(() => admitReader(db, limits), /WAL/);
      assert.equal(snapshot.prepare('SELECT COUNT(*) n FROM observations').get().n, 0);
      results.push(checkpoint);
    }
    snapshot.exec('ROLLBACK');
    const drained = sampleCheckpoint(db);
    assert.ok(!drained.blocked);
    admitReader(db, limits);
    assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, synchronous);
    console.log(JSON.stringify({ waves: results.length, blocked: results.filter(r => r.blocked).length,
      writerP95Ms: timings.sort((a,b) => a-b).at(-1), peakWalBytes: Math.max(...results.map(r => r.walBytes)),
      reserveMargin: Math.min(...results.map(r => r.freeBytes)) - limits.reserve,
      lastPinned: results.at(-1), drained, synchronous }));
  } finally { snapshot.close(); db.close(); }
  const reopened = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(reopened.prepare('SELECT COUNT(*) n FROM observations').get().n, 1024);
    console.log(JSON.stringify({ reopened: 1024, finalWalBytes: storagePressure(reopened).walBytes }));
  } finally { reopened.close(); }
} finally { rmSync(root, { recursive: true, force: true }); }
