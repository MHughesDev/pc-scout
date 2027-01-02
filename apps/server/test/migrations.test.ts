import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { inventoryExtensions } from '../src/inventory/extensions.js';
import { combinations, historical } from './fixtures/migration.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planMigration } from '../src/inventory/migration-plan.js';
import { inspect } from '../src/inventory/backup.js';
import { enroll, invalidateArchive } from '../src/inventory/archive-guard.js';
import { ValuationInputs } from '../src/valuation/inputs.js';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { INVENTORY_SCHEMA_VERSION, openDatabase } from '../src/inventory/database.js';

test('every historical DDL prefix supports the applicable extension and alert combinations', () => {
  for (let version = 0; version <= INVENTORY_SCHEMA_VERSION; version++) {
    for (const config of combinations(version)) {
      const db = new DatabaseSync(':memory:');
      try {
        historical(db, config);
        assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, version);
        assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
        assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
        const installed = inventoryExtensions(db, 'all');
        assert.equal(installed.includes('benchmarks_v1'), config.benchmarks);
        assert.equal(installed.includes('valuation_sales_v1'), config.valuation);
        if (version >= 8) assert.equal(!!db.prepare('SELECT 1 FROM alert_events').get(), config.alerts);
      } finally { db.close(); }
    }
  }
});

test('offline planner refuses low headroom, unsupported versions, unrelated files and live sidecars without writes', t => {
  const root = mkdtempSync(join(tmpdir(), 'migration-plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'standalone #1.sqlite');
  const db = new DatabaseSync(file);
  historical(db, { version: 6, alerts: false, valuation: true, benchmarks: false });
  db.exec('PRAGMA journal_mode=WAL');
  db.close();
  const before = readFileSync(file);
  const plan = planMigration(file, 1000, '');
  assert.equal(plan.from, 6);
  assert.equal(plan.to, INVENTORY_SCHEMA_VERSION);
  assert.equal(plan.pending.length, INVENTORY_SCHEMA_VERSION - 6);
  assert.equal(plan.counts.offers, 1);
  assert.equal(plan.counts.valuation_fx_v1, 1);
  assert.equal(plan.counts.benchmarks_v1, undefined);
  assert.ok(!JSON.stringify(plan).includes(root));
  assert.throws(() => planMigration(file, Number.MAX_SAFE_INTEGER, ''), /Insufficient/);
  assert.throws(() => planMigration(file, -1, ''), /reserve/);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readdirSync(root).length, 1);
  writeFileSync(file + '-wal', 'unfinished');
  assert.throws(() => planMigration(file, 1, ''), /sidecars/);
  const unknown = join(root, 'unknown.sqlite');
  const other = new DatabaseSync(unknown);
  other.exec('CREATE TABLE unrelated(x TEXT)');
  other.close();
  assert.throws(() => planMigration(unknown, 1, ''), /Unversioned/);
  const newer = new DatabaseSync(unknown);
  newer.exec('PRAGMA user_version=999');
  newer.close();
  const unchanged = readFileSync(unknown);
  assert.throws(() => planMigration(unknown, 1, ''), /Unsupported/);
  assert.throws(() => openDatabase(unknown), /Unsupported/);
  assert.deepEqual(readFileSync(unknown), unchanged);
});

// Only run on generated fixtures. Preserve all columns, including identifiers,
// except the wall-clock timestamp on newly installed bundled lookup releases.
function retained(db: DatabaseSync) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
  return Object.fromEntries(tables.map(({ name }) => {
    const rows = db.prepare('SELECT * FROM ' + name).all();
    if (name === 'hardware_releases') for (const row of rows) if (row.version !== 'old') delete row.loaded_ms;
    return [String(name), rows];
  }));
}

test('interrupted upgrade, clean upgrade and reopen agree across every starting version', t => {
  const root = mkdtempSync(join(tmpdir(), 'migration-rehearsal-'));
  const witness = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    if (witness !== undefined) process.env.PC_SCOUT_ARCHIVE_WITNESS = witness;
  });
  const exec = DatabaseSync.prototype.exec;
  let interrupt = false, locked = 0, longest = 0;
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    exec.call(this, sql);
    if (sql === 'BEGIN IMMEDIATE') locked = performance.now();
    if (sql === 'COMMIT' || sql === 'ROLLBACK') longest = Math.max(longest, performance.now() - locked);
    if (interrupt && sql === 'PRAGMA user_version = ' + INVENTORY_SCHEMA_VERSION) throw Error('interrupted DDL');
  });
  for (let version = 0; version <= INVENTORY_SCHEMA_VERSION; version++) {
    let cases = 0, elapsed = 0, input = 0, output = 0, before = 0, after = 0;
    longest = 0;
    for (const config of combinations(version)) {
      const source = join(root, version + '-' + (++cases) + '.sqlite');
      const retry = source + '.retry';
      const seed = new DatabaseSync(source);
      historical(seed, config);
      const prior = retained(seed);
      seed.close();
      const plan = planMigration(source, 1);
      input += plan.bytes;
      before += Object.values(plan.counts).reduce((n, count) => n + count, 0);
      copyFileSync(source, retry);
      if (version < INVENTORY_SCHEMA_VERSION) {
        interrupt = true;
        try { assert.throws(() => openDatabase(retry), /interrupted DDL/); }
        finally { interrupt = false; }
        const check = new DatabaseSync(retry);
        assert.equal(check.prepare('PRAGMA user_version').get()!.user_version, version);
        assert.deepEqual(retained(check), prior);
        check.close();
      }
      const start = performance.now();
      const db = openDatabase(retry);
      elapsed += performance.now() - start;
      const snapshot = inspect(db);
      assert.equal(snapshot.schemaVersion, INVENTORY_SCHEMA_VERSION);
      assert.deepEqual(inventoryExtensions(db, 'all'), plan.extensions);
      const result = retained(db);
      for (const [name, rows] of Object.entries(prior)) {
        if (name === 'offers' && version < 7) rows[0]!.title_lower = 'original kit';
        if (name.startsWith('hardware_')) {
          assert.deepEqual(result[name]!.filter(row => row.version === 'old'), rows);
        } else assert.deepEqual(result[name], rows);
      }
      after += Object.values(snapshot.counts).reduce((n, count) => n + count, 0);
      db.close();
      output += statSync(retry).size;
      for (const file of [source, retry]) {
        const reopened = openDatabase(file);
        assert.deepEqual(inspect(reopened), snapshot);
        assert.deepEqual(retained(reopened), result);
        reopened.close();
      }
    }
    t.diagnostic(JSON.stringify({ version, cases, input, output, before, after, elapsed, longest }));
  }
});

test('failed optional extension installation rolls back independently and leaves the ledger retryable', () => {
  const db = openDatabase(':memory:');
  try {
    db.exec("CREATE TABLE valuation_sales_time(reason TEXT); INSERT INTO valuation_sales_time VALUES('collision')");
    assert.throws(() => new ValuationInputs(db), /already|table/i);
    assert.deepEqual(inventoryExtensions(db, 'all'), []);
    assert.equal(db.prepare('SELECT reason FROM valuation_sales_time').get()!.reason, 'collision');
    db.exec('DROP TABLE valuation_sales_time');
    new ValuationInputs(db);
    assert.equal(inventoryExtensions(db, 'all').length, 6);
    assert.equal(inspect(db).counts.valuation_sales_v1, 0);
  } finally { db.close(); }
});

test('planning and upgrade reject an older epoch and do not roll back the witness', t => {
  const root = mkdtempSync(join(tmpdir(), 'migration-seal-'));
  const prior = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  const file = join(root, 'v6.sqlite'), path = join(root, 'authority.sqlite');
  process.env.PC_SCOUT_ARCHIVE_WITNESS = path;
  t.after(() => {
    if (prior === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = prior;
    rmSync(root, { recursive: true, force: true });
  });
  const db = new DatabaseSync(file);
  historical(db, { version: 6, alerts: false, valuation: false, benchmarks: false });
  enroll(db);
  db.close();
  assert.equal(planMigration(file, 1).enrolled, true);
  assert.throws(() => planMigration(file, 1, ''), /witness/);
  const interrupted = new DatabaseSync(file);
  interrupted.exec('BEGIN IMMEDIATE');
  invalidateArchive(interrupted);
  interrupted.exec('ROLLBACK');
  interrupted.close();
  const epoch = readFileSync(path);
  assert.throws(() => planMigration(file, 1), /epoch/);
  assert.throws(() => openDatabase(file), /epoch/);
  assert.deepEqual(readFileSync(path), epoch);
  const check = new DatabaseSync(file);
  assert.equal(check.prepare('PRAGMA user_version').get()!.user_version, 6);
  check.close();
});
