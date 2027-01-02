import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { diskSamples, footprint, storageSeries } from '../src/inventory/footprint.js';
import { openDatabase } from '../src/inventory/database.js';

test('physical lengths count hard links once and leave symlinks, paths and partial samples out',
  { skip: process.platform === 'win32' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'footprint-secret-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'inventory');
    const archives = join(dir, 'archives'), backups = join(dir, 'backups'), publications = join(dir, 'pub');
    for (const root of [archives, backups, publications]) mkdirSync(root, { mode: 0o700 });
    writeFileSync(file, Buffer.alloc(16));
    writeFileSync(file + '-wal', Buffer.alloc(8));
    writeFileSync(join(archives, 'original'), 'abcd');
    linkSync(join(archives, 'original'), join(backups, 'hard'));
    linkSync(file, join(backups, 'other'));
    symlinkSync(dir, join(backups, 'loop'));
    symlinkSync(file, join(archives, 'external'));
    writeFileSync(join(backups, 'copy'), 'abc');
    const roots = { archives, backups, publications };
    const report = diskSamples(file, roots);
    const { classes: c } = report;
    assert.deepEqual(Object.values(c).map(x => x.bytes), [16, 8, 0, 4, 0, 3]);
    assert.equal(c.archives.skipped, 1);
    assert.equal(c.backups.skipped, 1);
    assert.equal(c.backups.links, 2);
    assert.ok(report.available !== null);
    assert.ok(!JSON.stringify(report).includes(dir));
    assert.equal(diskSamples(file, roots, 1).classes.archives.state, 'limit');
    assert.equal(diskSamples(file, { archives: join(backups, 'loop') }).classes.archives.bytes, null);
    chmodSync(archives, 0o755);
    assert.equal(diskSamples(file, roots).classes.archives.bytes, null);
    rmSync(publications, { recursive: true });
    assert.equal(diskSamples(file, roots).classes.publications.state, 'unavailable');
  });

test('measure physical WAL separately from SQLite pages and suppress external roots in memory',
  { skip: process.platform === 'win32' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'footprint-'));
    const db = openDatabase(join(dir, 'measured.sqlite'));
    const memory = openDatabase(':memory:');
    t.after(() => { db.close(); memory.close(); rmSync(dir, { recursive: true, force: true }); });
    const result = footprint(db, Date.now(), {});
    assert.ok(result.classes.wal.bytes! > 0);
    assert.equal(result.classes.archives.state, 'unconfigured');
    const isolated = footprint(memory, Date.now(), { PC_SCOUT_ARCHIVE_DIR: dir });
    assert.equal(isolated.classes.archives.state, 'memory');
    assert.equal(isolated.available, null);
  });

test('UTC growth retains missing days and excludes future and mismatched samples', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const day = 86_400_000;
    db.exec('CREATE TABLE daily_storage(utc_day INTEGER PRIMARY KEY,sampled_ms,bytes)');
    const insert = db.prepare('INSERT INTO daily_storage VALUES(?,?,?)');
    for (const n of [1, 36, 397, 399, 400]) insert.run(n, n * day + 1, n * 100);
    insert.run(398, 397 * day, 1);
    const report = storageSeries(db, 400 * day);
    assert.equal(report.firstMs, 36 * day);
    assert.equal(report.days.length, 365);
    assert.equal(report.days[0], 3600);
    assert.deepEqual(report.days.slice(-4), [39700, null, 39900, null]);
  } finally { db.close(); }
});
