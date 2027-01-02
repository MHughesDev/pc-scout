import { writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { backupSet, type BackupInput } from '../src/host/backup-set.js';
import { enrollInventory, publishPaged } from '../src/inventory/archive.js';
import { forgetOffer } from '../src/inventory/maintenance.js';
import { openDatabase } from '../src/inventory/database.js';
import { scheduleStore } from '../src/market/schedule.js';
import { pageSchema } from '../src/saved/pages.js';
import { budgetEvidence, checkRecoveryBudget, restoreDrill, type RecoveryReview } from '../src/host/recovery-check.js';

function approved(at: number): RecoveryReview {
  return {
    trial: { kind: 'simulation', days: 7, restarted: true, reconciled: true, cutoffMs: at - 1 },
    budget: { agreedAt: at - 700_000_000, trialStartedAt: at - 600_000_000, maxRecoveryMs: 60_000, maxLossMs: 600_000 },
    incidentAt: at, reviewedAt: at, validUntil: at + 120_000,
    privateStorageApproved: true, independentStorage: true, currentGrantsChecked: true,
    latestApprovedDigest: 'a'.repeat(64), independentBudgetDigest: 'b'.repeat(64),
    laterDeletions: 0, unresolvedChanges: 0,
  };
}

test('require pre-trial budgets, seven UTC dates, current approvals and resolved post-snapshot evidence', () => {
  const now = Date.now(), proof = approved(now);
  assert.equal(checkRecoveryBudget(proof, now, now).lossMs, 0);
  for (const changed of [
    { budget: { ...proof.budget, agreedAt: now } },
    { trial: { ...proof.trial, restarted: false } }, { trial: { ...proof.trial, days: 6 } },
    { trial: { ...proof.trial, reconciled: false } }, { currentGrantsChecked: false },
    { independentStorage: false }, { validUntil: now }, { laterDeletions: 1 },
    { unresolvedChanges: 1 }, { independentBudgetDigest: '' }, { incidentAt: now + 1 },
  ]) assert.throws(() => checkRecoveryBudget({ ...proof, ...changed } as RecoveryReview, now, now));
  assert.throws(() => checkRecoveryBudget(proof, now + 1, now));
  proof.trial.cutoffMs = now - 700_000;
  assert.throws(() => checkRecoveryBudget(proof, now - 600_001, now), /loss budget/);
  assert.equal(checkRecoveryBudget(proof, now - 600_000, now).lossMs, 600_000);
});

async function host(t: TestContext, enrolled = false) {
  const root = mkdtempSync(join(tmpdir(), 'pc-drill-'));
  const old = { ...process.env };
  for (const key of ['PC_SCOUT_ARCHIVE_WITNESS','PC_SCOUT_BUDGET_DB','PC_SCOUT_SCHEDULED']) delete process.env[key];
  process.env.PC_SCOUT_MODE = 'fixtures';
  t.after(() => {
    for (const key of ['PC_SCOUT_ARCHIVE_WITNESS','PC_SCOUT_BUDGET_DB','PC_SCOUT_SCHEDULED','PC_SCOUT_MODE']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
    rmSync(root, { recursive: true, force: true });
  });
  for (const name of ['market','saved','drills','archive']) mkdirSync(join(root, name), { mode: 0o700 });
  const input: BackupInput = { database: join(root, 'saved/db'), market: join(root, 'market'),
    writersStopped: true, privateBackupApproved: true, channels: ['weekly'] };
  const db = openDatabase(input.database);
  db.exec(pageSchema);
  db.exec(`INSERT INTO runs VALUES('r',1,2,'completed','part',4);
    INSERT INTO offers(id,provider,external_id,first_ms,last_ms) VALUES(1,'p','x',1,1);
    INSERT INTO observations(id,offer_id,run_id,observed_ms,title,kind,format,amount,currency,snapshot)
      VALUES(1,1,'r',1,'synthetic','part','fixed',2,'USD','{}');
    UPDATE offers SET latest=1;
    INSERT INTO saved_searches(id,owner,revision,format,name,query,interval_min,enabled,next_ms,status)
    VALUES('s','local',1,1,'test','{}',30,1,100,'pending');
    INSERT INTO scheduled_requests VALUES('p', 345);
    INSERT INTO scheduled_cooldowns VALUES('p', 678);
    INSERT INTO scheduled_pages_v1 VALUES('s', 2, 100);`);
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='scheduled_pages_v2'").get()) {
    db.prepare("INSERT INTO scheduled_pages_v2 VALUES('s','p',1,?,2,4,123,100)").run('1'.repeat(64));
  }
  db.close();
  scheduleStore(input.market).close();
  if (enrolled) {
    input.archive = join(root, 'archive');
    process.env.PC_SCOUT_ARCHIVE_WITNESS = join(root, 'witness');
    enrollInventory(input.database);
    for (const folder of ['market/data', 'energy/data']) mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, 'market/data/2027-W01.json'), 'synthetic');
    writeFileSync(join(root, 'energy/data/manifest.json'), 'synthetic');
    publishPaged(input.database, input.archive, undefined, root);
  }
  const budget = process.env.PC_SCOUT_BUDGET_DB = join(root, 'quotas');
  const quota = new DatabaseSync(budget);
  quota.exec(`CREATE TABLE budget_rules(id INTEGER PRIMARY KEY, policy TEXT, clock INTEGER);
    INSERT INTO budget_rules VALUES(1,'{}',0);
    CREATE TABLE budget_slots(token TEXT, provider TEXT, host TEXT, grant_id TEXT, channel TEXT, at INTEGER, dispatched INTEGER);
    INSERT INTO budget_slots VALUES('synthetic','p','synthetic.invalid','test','scheduled',1,2);
    CREATE TABLE budget_pauses(scope TEXT, label TEXT, until_ms INTEGER);
    CREATE TABLE budget_counts(channel TEXT,scope TEXT,outcome TEXT,n INTEGER);`);
  quota.close();
  const { chmodSync } = await import('node:fs');
  chmodSync(budget, 0o600);
  const source = join(root, 'set'), target = join(root, 'drills/one');
  const receipt = await backupSet(input, source);
  const review = approved(receipt.captured);
  review.latestApprovedDigest = receipt.digest;
  review.independentBudgetDigest = budgetEvidence();
  return { input, root, budget, source, target, review };
}

test('an expired or incorrect independent approval cannot open a stale backup', async t => {
  const { input, source, target, review, budget } = await host(t);
  await assert.rejects(restoreDrill(source, target, { ...review, latestApprovedDigest: 'f'.repeat(64) }, input), /stale/);
  const db = new DatabaseSync(budget);
  db.exec("INSERT INTO budget_slots VALUES('later','p','synthetic.invalid','test','scheduled',2,2)");
  db.close();
  await assert.rejects(restoreDrill(source, target, review, input), /changed budget/);
  assert.equal(existsSync(target), false);
});

test('current witness required before recovering paged enrolled sets', async t => {
  const { input, source, target, review } = await host(t, true);
  const db = new DatabaseSync(process.env.PC_SCOUT_ARCHIVE_WITNESS!);
  db.exec('UPDATE authority SET epoch=epoch+1, latest=NULL');
  db.close();
  await assert.rejects(restoreDrill(source, target, review, input));
  assert.equal(existsSync(target), false);
});

for (const enrolled of [false, true]) test('standalone writer can resume only on probe copy, enrolled=' + enrolled, async t => {
  const { input, source, target, review } = await host(t, enrolled);
  const report = await restoreDrill(source, target, review, input);
  t.diagnostic(JSON.stringify(report));
  assert.equal(report.isolatedWriter, true);
  assert.equal(report.observations, 1);
  await assert.rejects(restoreDrill(source,target,review,input));
  assert.equal(report.decision, 'hold');
  assert.equal(report.restartAuthorized, false);
  assert.equal(report.withinTime, true);
  assert.equal(report.lossMs, 0);
  for (const file of [input.database, join(target,'saved/inventory.sqlite')]) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) AS n FROM runs').get()?.n, 1);
      assert.equal(db.prepare('SELECT enabled FROM saved_searches').get()?.enabled, file === input.database ? 1 : 0);
      assert.equal(db.prepare('SELECT count(*) AS n FROM scheduled_pages_v1').get()?.n, file === input.database ? 1 : 0);
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='scheduled_pages_v2'").get()) {
        assert.equal(db.prepare('SELECT count(*) AS n FROM scheduled_pages_v2').get()?.n, file === input.database ? 1 : 0);
      }
    } finally { db.close(); }
  }
});

test('never resume with a stale consent or an extra spent request and never overwrite a drill', async t => {
  const { input, source, target, review, root } = await host(t);
  let db = new DatabaseSync(input.database);
  db.exec("INSERT INTO scheduled_requests VALUES('p',999)");
  db.close();
  await assert.rejects(restoreDrill(source, target, review, input), /divergence/);
  assert.equal(existsSync(target), false);
  db = new DatabaseSync(input.database);
  db.exec("UPDATE saved_searches SET enabled=0,next_ms=NULL,revision=2,status='paused'");
  db.close();
  const second = join(root,'drills/two');
  await assert.rejects(restoreDrill(source, second, review, input), /consent changed/);
  assert.equal(existsSync(second), false);
});

test('post-cutoff erasure of an ordinary offer prevents restoration before a destination exists', async t => {
  const { input, source, target, review } = await host(t);
  const db = openDatabase(input.database);
  try { forgetOffer(db, 1, 1, () => {}); } finally { db.close(); }
  await assert.rejects(restoreDrill(source, target, review, input), /post-cutoff/);
  assert.equal(existsSync(target), false);
});
