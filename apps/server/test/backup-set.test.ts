import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { enrollInventory, publish } from '../src/inventory/archive.js';
import { backupSet, restoreSet, withDrainedStores, type BackupInput } from '../src/host/backup-set.js';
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

test('seal only complete sets with intact publisher leases, pauses and approved files', async t => {
  const { root, input, market } = fixture(t);
  writeFileSync(join(market, 'credentials.json'), 'excluded');
  writeFileSync(join(market, '.pending-new'), 'excluded');
  const target = join(root, 'first');
  const report = await backupSet(input, target);
  assert.equal(report.files, 3);
  assert.match(report.digest, /^[a-f0-9]{64}$/);
  assert.equal(existsSync(join(target, 'market/credentials.json')), false);
  assert.equal(readFileSync(join(target, 'set.json'), 'utf8').includes('private'), false);
  await assert.rejects(() => backupSet(input, target));
  for (const [name, hook] of [
    ['interrupt', () => { throw Error('power loss'); }],
    ['changed', () => writeFileSync(join(market, '2027-W01.json'), 'invalid')],
  ] as const) {
    const dir = join(root, name);
    await assert.rejects(() => backupSet(input, dir, hook));
    assert.equal(existsSync(join(dir, 'set.json')), false);
  }
  await assert.rejects(() => backupSet(input, join(root, 'corrupt')), /unvalidated weeks/);
});

for (const enrolled of [false, true]) test('restore paused with quota parity, enrolled=' + enrolled, async t => {
  const { root, input, database } = fixture(t);
  const set = join(root, 'set'), target = join(root, 'restore');
  if (enrolled) {
    input.archive = join(root, 'archive');
    mkdirSync(input.archive, { mode: 0o700 });
    process.env.PC_SCOUT_ARCHIVE_WITNESS = join(root, 'witness');
    enrollInventory(database);
    const publicRoot = join(root, 'public');
    for (const dir of ['market/data', 'energy/data']) mkdirSync(join(publicRoot, dir), { recursive: true });
    writeFileSync(join(publicRoot, 'market/data/2027-W01.json'), 'week');
    writeFileSync(join(publicRoot, 'energy/data/manifest.json'), 'metadata');
    publish(database, input.archive, undefined, publicRoot);
  }
  const result = await backupSet(input, set);
  assert.equal(existsSync(join(set, 'witness')), false);
  assert.equal(existsSync(join(set, 'inventory.sqlite')), !enrolled);
  assert.throws(() => restoreSet(set, target, 'wrong'));
  assert.equal(existsSync(target), false);
  const restored = restoreSet(set, target, result.digest);
  t.diagnostic(JSON.stringify(restored));
  assert.equal(restored.collectionEnabled, false);
  assert.equal(restored.decision, 'hold');
  const copy = new DatabaseSync(join(target, 'saved/inventory.sqlite'), { readOnly: true });
  assert.equal(copy.prepare('SELECT enabled FROM saved_searches').get()?.enabled, 0);
  assert.equal(copy.prepare('SELECT until_ms FROM scheduled_cooldowns').get()?.until_ms, 123456);
  assert.equal(copy.prepare('SELECT sent_ms FROM scheduled_requests').get()?.sent_ms, 12345);
  copy.close();
  assert.throws(() => restoreSet(set, target, result.digest));
  if (enrolled) {
    const db = new DatabaseSync(process.env.PC_SCOUT_ARCHIVE_WITNESS!);
    db.exec('UPDATE authority SET epoch=epoch+1, latest=NULL');
    db.close();
  } else rmSync(join(set, 'market/catalog/.catalog.sqlite'));
  assert.throws(() => restoreSet(set, join(root, 'other'), result.digest));
  assert.equal(existsSync(join(root, 'other')), false);
});

test('live supervisor blocks capture and its logs and lock databases stay outside the set', async t => {
  const { root, market, input } = fixture(t);
  const { withSupervisorsStopped } = await import('../src/host/supervisor.js');
  const target = join(root, 'set');
  writeFileSync(join(market, '.pc-passes.log'), 'redacted');
  await withSupervisorsStopped([market], async () => {
    await assert.rejects(backupSet(input, target), /locked/);
    assert.equal(existsSync(target), false);
  });
  await backupSet(input, target);
  for (const name of ['.pc-passes.log', '.pc-supervisor.sqlite', '.pc-child.sqlite']) {
    assert.equal(existsSync(join(target, 'market', name)), false);
  }
});
