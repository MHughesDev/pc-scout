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

import { compareRetention, readRetentionReport } from '../src/inventory/retention-effect.js';
import { backupInventory } from '../src/inventory/backup.js';
import { compactHistory, forgetOffer } from '../src/inventory/maintenance.js';
import { ProductCatalog } from '../src/inventory/catalog.js';
import { historical } from './fixtures/migration.js';

test('a comparison uses matched private copies and measures actual correction, compaction and removal',
  { skip: process.platform === 'win32' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'retention-secret-'));
    const path = join(dir, 'inventory.sqlite');
    const db = new DatabaseSync(path);
    t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
    historical(db, { version: 9, alerts: false, valuation: false, benchmarks: false });
    db.exec(`PRAGMA foreign_keys=ON;
      INSERT INTO runs VALUES ('extra',2,3,'completed','part',1);
      INSERT INTO observations VALUES(72,43,'extra',2,'kit','part','memory','new','fixed',95,'USD','{}');`);
    const copy = (label: string) => {
      const file = join(dir, label);
      backupInventory(path, file);
      return file;
    };
    const initial = copy('a');
    new ProductCatalog(db).correct(43, 55, null);
    const corrected = copy('b');
    const effect = compareRetention('correction', initial, corrected);
    assert.equal(effect.after.corrections, 1);
    assert.throws(() => compareRetention('removal', initial, corrected));
    assert.equal(compactHistory(db, 1, 10, () => {}).removed, 1);
    const compacted = copy('c');
    const compact = compareRetention('compaction', corrected, compacted);
    assert.equal(compact.after.observations, compact.before.observations - 1);
    assert.equal(forgetOffer(db, 43, 71, () => {}).samples, 1);
    const removed = copy('d');
    const removal = compareRetention('removal', compacted, removed);
    assert.equal(removal.after.offers, 0);
    assert.ok(!JSON.stringify(removal).includes(dir));
    db.exec("INSERT INTO runs VALUES ('intervening',11,12,'completed','part',1)");
    assert.throws(() => compareRetention('removal', compacted, copy('e')));
    writeFileSync(initial + '-wal', 'unsettled');
    assert.throws(() => compareRetention('correction', initial, corrected));
    const report = join(dir, 'effect.json');
    writeFileSync(report, JSON.stringify({ ...effect, private: dir }), { mode: 0o600 });
    assert.deepEqual(readRetentionReport(report), effect);
    chmodSync(report, 0o644);
    assert.equal(readRetentionReport(report), null);
    chmodSync(report, 0o600);
    writeFileSync(report, JSON.stringify({ ...effect, operation: dir }));
    assert.equal(readRetentionReport(report), null);
  });
