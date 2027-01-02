import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { snapshotSet, withDrainedStores, type BackupInput } from '../src/host/backup-set.js';
import { openDatabase } from '../src/inventory/database.js';
import { scheduleStore } from '../src/market/schedule.js';
import { reserveDay, finishDay } from '../src/market/daily-state.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-set-'));
  const prior = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (prior === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = prior;
    rmSync(root, { recursive: true, force: true });
  });
  const market = join(root, 'market'), database = join(root, 'saved/inventory.sqlite');
  for (const path of ['saved','market','market/catalog']) mkdirSync(join(root,path), { mode: 0o700 });
  const db = openDatabase(database);
  const at = Date.now() - 1000;
  db.prepare("INSERT INTO runs VALUES('run-a',?,?, 'completed','part',4)").run(at, at);
  db.exec(`INSERT INTO saved_searches(id,owner,revision,format,name,query,interval_min,enabled,next_ms,status)
    VALUES('s','local',1,1,'private','{}',30,1,1,'pending');
    INSERT INTO scheduled_cooldowns VALUES('p',123456);
    INSERT INTO scheduled_requests VALUES('p',12345);`);
  db.close();
  const weekly = scheduleStore(market);
  weekly.close();
  const daily = join(market, 'catalog/.catalog.sqlite');
  const state = new DatabaseSync(daily);
  reserveDay(state, at, 'a');
  finishDay(state, 'a', at, 'cached');
  state.prepare('UPDATE daily_attempt SET retryAfter=?').run(at + 3600_000);
  state.close();
  const input: BackupInput = { database, market, channels: ['catalog','weekly'], writersStopped: true, privateBackupApproved: true };
  return { root, input, daily, database, market };
}

test('refuse absent consent, active writers, unreconciled attempts and missing daily reservations', t => {
  const { input, database, daily } = fixture(t);
  const run = () => withDrainedStores(input, () => true);
  assert.throws(() => withDrainedStores({ ...input, writersStopped: false as true }, () => {}));
  const locked = new DatabaseSync(database);
  locked.exec('BEGIN IMMEDIATE');
  assert.throws(run);
  locked.close();
  assert.ok(run());
  const db = new DatabaseSync(daily);
  db.exec("UPDATE daily_attempt SET state='running',token='owner',leasedUntil=1");
  db.close();
  assert.throws(run, /daily lease/);
  rmSync(daily);
  assert.throws(run);
});

test('writer fences span both families and release on exception', t => {
  const { input, daily, database } = fixture(t);
  assert.throws(() => withDrainedStores(input, () => {
    for (const file of [daily, database]) {
      const other = new DatabaseSync(file);
      try { assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked/); } finally { other.close(); }
    }
    throw Error('interrupted');
  }), /interrupted/);
  assert.equal(withDrainedStores(input, (_, stores) => stores.size), 2);
});

function build(input: BackupInput, target: string, hook?: () => void) {
  return withDrainedStores(input, (db, stores) => snapshotSet(input, target, db, stores, hook));
}

test('seal only complete sets with intact publisher leases, pauses and approved files', t => {
  const { root, input, market } = fixture(t);
  writeFileSync(join(market, 'credentials.json'), 'excluded');
  writeFileSync(join(market, '.pending-new'), 'excluded');
  const target = join(root, 'first');
  const report = build(input, target);
  assert.equal(report.files, 3);
  assert.match(report.digest, /^[a-f0-9]{64}$/);
  assert.equal(existsSync(join(target, 'market/credentials.json')), false);
  assert.equal(readFileSync(join(target, 'set.json'), 'utf8').includes('private'), false);
  assert.throws(() => build(input, target));
  for (const [name, hook] of [
    ['interrupt', () => { throw Error('power loss'); }],
    ['changed', () => writeFileSync(join(market, '2027-W01.json'), 'invalid')],
  ] as const) {
    const dir = join(root, name);
    assert.throws(() => build(input, dir, hook));
    assert.equal(existsSync(join(dir, 'set.json')), false);
  }
  assert.throws(() => build(input, join(root, 'corrupt')), /unvalidated weeks/);
});
