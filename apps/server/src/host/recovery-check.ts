// Offline recovery assessment. This module has no launch, transfer or network
// operation. Even a successful comparison cannot authorize real collection.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { backupInventory, inspect } from '../inventory/backup.js';
import { openDatabase, transaction } from '../inventory/database.js';
import { restoreSet, withDrainedStores, type BackupInput } from './backup-set.js';
import { withSupervisorsStopped } from './supervisor.js';

export interface RecoveryBudget {
  agreedAt: number;
  trialStartedAt: number;
  maxLossMs: number;
  maxRecoveryMs: number;
}

export interface TrialEvidence {
  kind: 'simulation' | 'private';
  days: number;
  restarted: boolean;
  reconciled: boolean;
  cutoffMs: number;
}

export interface RecoveryReview {
  budget: RecoveryBudget;
  trial: TrialEvidence;
  incidentAt: number;
  reviewedAt: number;
  validUntil: number;
  latestApprovedDigest: string;
  privateStorageApproved: true;
  independentStorage: true;
  currentGrantsChecked: true;
  laterDeletions: number;
  unresolvedChanges: number;
  independentBudgetDigest: string;
}

function check(value: unknown, code: string): asserts value {
  if (!value) throw Error('Recovery held: ' + code);
}

const digest = /^[a-f0-9]{64}$/;
const day = 86_400_000;

export function checkRecoveryBudget(review: RecoveryReview, captured: number, now: number) {
  const { trial, budget } = review;
  check([captured, now, review.reviewedAt, review.incidentAt, review.validUntil, trial.cutoffMs,
    budget.agreedAt, budget.trialStartedAt, budget.maxLossMs, budget.maxRecoveryMs]
    .every(n => Number.isSafeInteger(n) && n >= 0), 'invalid time or limit');
  check(budget.maxRecoveryMs > 0 && budget.agreedAt <= budget.trialStartedAt &&
    budget.trialStartedAt <= trial.cutoffMs, 'agree budgets before trial');
  check((trial.kind === 'simulation' || trial.kind === 'private') && trial.days === 7 &&
    trial.restarted === true && trial.reconciled === true &&
    Math.floor(trial.cutoffMs / day) - Math.floor(budget.trialStartedAt / day) >= 6,
  'missing trial evidence');
  check(trial.cutoffMs <= captured && captured <= review.incidentAt && review.incidentAt <= review.reviewedAt &&
    review.reviewedAt <= now && now < review.validUntil, 'invalid recovery chronology');
  check(review.privateStorageApproved === true && review.independentStorage === true &&
    review.currentGrantsChecked === true && digest.test(review.latestApprovedDigest) &&
    digest.test(review.independentBudgetDigest), 'missing approval');
  check(review.laterDeletions === 0 && review.unresolvedChanges === 0, 'unresolved changes or deletions');
  const lossMs = review.incidentAt - captured;
  check(lossMs <= budget.maxLossMs, 'loss budget exceeded');
  return { cutoffMs: captured, lossMs, maxLossMs: budget.maxLossMs, maxRecoveryMs: budget.maxRecoveryMs };
}

function compareFile(path: string) {
  const st = lstatSync(path);
  check(st.isFile() && st.nlink === 1 && isAbsolute(path) && path === realpathSync(path) &&
    process.getuid && st.uid === process.getuid() && !(st.mode & 0o077), 'private standalone file required');
  return st;
}

function rows(db: DatabaseSync, queries: string[]) {
  const hash = createHash('sha256');
  for (const sql of queries) {
    hash.update(sql);
    for (const row of db.prepare(sql).iterate()) hash.update(JSON.stringify(row) + '\n');
  }
  return hash.digest('hex');
}

/** Freeze a detached fingerprint of the *current* independent authority.
 * A missing authority or an unresolved dispatch must never mint a new slot. */
export function budgetEvidence() {
  const file = process.env.PC_SCOUT_BUDGET_DB;
  check(file, 'missing budget authority');
  compareFile(file);
  for (const suffix of ['-wal','-shm','-journal']) {
    check(!lstatSync(file + suffix, { throwIfNoEntry: false }), 'budget still in use');
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    check(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok' &&
      db.prepare('SELECT 1 FROM budget_rules WHERE id=1 AND clock<=? AND json_valid(policy)').get(Date.now()) &&
      !db.prepare('SELECT 1 FROM budget_slots WHERE dispatched NOT IN (0,2)').get(),
    'unresolved dispatch or invalid budget');
    return rows(db, ['SELECT id,policy,clock FROM budget_rules ORDER BY id',
      'SELECT token,provider,host,grant_id,channel,at,dispatched FROM budget_slots ORDER BY token',
      'SELECT scope,label,until_ms FROM budget_pauses ORDER BY scope,label',
      'SELECT channel,scope,outcome,n FROM budget_counts ORDER BY channel,scope,outcome']);
  } finally { db.close(); }
}

function restoreApproved(source: string, target: string, review: RecoveryReview, survivor: DatabaseSync) {
  const receipt = join(source, 'set.json');
  check(compareFile(receipt).size <= 32 * 1024 * 1024, 'oversize receipt');
  const data = readFileSync(receipt);
  check(createHash('sha256').update(data).digest('hex') === review.latestApprovedDigest,
    'stale backup receipt');
  const { captured, records } = JSON.parse(data.toString('utf8'));
  const budgets = checkRecoveryBudget(review, captured, Date.now());
  check(budgetEvidence() === review.independentBudgetDigest, 'changed budget authority');
  for (const file of [process.env.PC_SCOUT_BUDGET_DB, process.env.PC_SCOUT_ARCHIVE_WITNESS]) {
    if (file) check(!file.startsWith(source + sep) && !file.startsWith(target + sep),
      'independent authorities required');
  }
  function current(sql: string) {
    const hash = createHash('sha256');
    for (const row of survivor.prepare(sql).iterate()) hash.update(JSON.stringify(row) + '\n');
    return hash.digest('hex');
  }
  check(current('SELECT id,revision,enabled FROM saved_searches ORDER BY id') === records.consent, 'consent changed');
  check(current('SELECT * FROM scheduled_requests ORDER BY sent_ms,provider') === records.requests &&
    current('SELECT * FROM scheduled_cooldowns ORDER BY provider') === records.cooldowns, 'saved quota divergence');
  check(current('SELECT id FROM runs ORDER BY id') === records.runs &&
    isDeepStrictEqual(inspect(survivor), records.totals), 'post-cutoff inventory divergence');
  const output = restoreSet(source, target, review.latestApprovedDigest);
  check(output.captured === captured && !output.collectionEnabled && output.matchedBeforePause,
    'wrong recovery cutoff');
  return { budgets, output };
}

// Compare ordered rows, including post-cutoff removals that would not change
// total counts. Pausing an enabled search advances its revision once.
const ledgerQueries = [
  'SELECT * FROM runs ORDER BY id', 'SELECT * FROM offers ORDER BY id',
  'SELECT * FROM observations ORDER BY id', 'SELECT * FROM deletion_watermarks ORDER BY entity',
  'SELECT * FROM products ORDER BY id', 'SELECT * FROM product_decisions ORDER BY id',
  'SELECT id,owner,revision+enabled AS rev,format,name,query,interval_min FROM saved_searches ORDER BY id',
  'SELECT * FROM saved_sources ORDER BY search_id,provider',
  'SELECT * FROM scheduled_requests ORDER BY sent_ms,provider', 'SELECT * FROM scheduled_cooldowns ORDER BY provider',
];

const storeFiles = {
  weekly: '.market-writer.sqlite', catalog: 'catalog/.catalog.sqlite', storage: 'storage/.catalog.sqlite',
  identifiers: 'storage/identifiers/.catalog.sqlite', histories: 'catalog/histories/.catalog.sqlite',
};

function compareSurvivor(target: string, db: DatabaseSync, stores: Map<keyof typeof storeFiles, DatabaseSync>,
  channels: (keyof typeof storeFiles)[]) {
  const path = join(target, 'saved/inventory.sqlite');
  const restored = new DatabaseSync(path, { readOnly: true });
  let observations = 0;
  try {
    restored.exec('PRAGMA trusted_schema=OFF');
    observations = inspect(restored).counts.observations!;
    check(!restored.prepare('SELECT 1 FROM saved_searches WHERE enabled OR lease_ms IS NOT NULL').get(),
      'unexpected active schedule');
    for (const table of ['scheduled_pages_v1','scheduled_pages_v2']) {
      if (restored.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) {
        check(!restored.prepare('SELECT 1 FROM ' + table).get(), 'checkpoint still active');
      }
    }
    check(rows(restored, ledgerQueries) === rows(db, ledgerQueries), 'ledger or saved quota divergence');
  } finally { restored.close(); }
  check(stores.size === channels.length, 'scope changed');
  for (const channel of channels) {
    const current = stores.get(channel);
    check(current, 'scope mismatch');
    const recovered = new DatabaseSync(join(target, 'market', storeFiles[channel]), { readOnly: true });
    try {
      const queries = channel === 'weekly'
        ? ['SELECT * FROM automatic_market ORDER BY id', 'SELECT * FROM weekly_publisher ORDER BY id']
        : ['SELECT * FROM daily ORDER BY id', 'SELECT * FROM daily_attempt ORDER BY id'];
      check(rows(current, queries) === rows(recovered, queries), 'publisher state divergence');
    } finally { recovered.close(); }
  }
  return { observations, path };
}

// Use an extra private copy. No synthetic run is committed to either the
// failed installation or the isolated recovery target.
function writerProbe(path: string) {
  const dir = mkdtempSync(join(dirname(path), '.probe-'));
  try {
    const probe = join(dir, 'probe.sqlite');
    backupInventory(path, probe);
    const writer = openDatabase(probe);
    const id = 'drill-' + randomUUID();
    const fakeTransport = () => new Response('[]', { status: 200 });
    try {
      const peer = new DatabaseSync(probe);
      try {
        transaction(writer, () => {
          let fenced = false;
          try { peer.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE'); }
          catch (err) { fenced = err instanceof Error && Reflect.get(err, 'errcode') === 5; }
          check(fenced, 'second writer acquired the inventory');
          check(fakeTransport().ok, 'fixture request failed');
          const now = Date.now();
          const save = writer.prepare("INSERT OR IGNORE INTO runs VALUES(?,?,?,'completed','part',4)");
          check(save.run(id, now, now).changes === 1 && save.run(id, now, now).changes === 0, 'run replay');
        });
      } finally { peer.close(); }
    } finally { writer.close(); }
    const reopened = new DatabaseSync(probe, { readOnly: true });
    try {
      check(reopened.prepare('SELECT count(*) AS n FROM runs WHERE id=?').get(id)?.n === 1, 'writer reopen');
      inspect(reopened);
    } finally { reopened.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export async function restoreDrill(source: string, target: string, review: RecoveryReview, survivor: BackupInput) {
  const start = performance.now();
  check(review.privateStorageApproved === true && review.independentStorage === true &&
    survivor.privateBackupApproved === true && survivor.writersStopped === true, 'unapproved drill');
  const roots = [dirname(survivor.database), survivor.market];
  for (const root of [...roots, ...(survivor.archive ? [survivor.archive] : [])]) {
    check(target !== root && !target.startsWith(root + sep) && !root.startsWith(target + sep),
      'overlapping drill storage');
  }
  if (review.trial.kind === 'private') {
    const destination = lstatSync(dirname(target));
    for (const path of [...roots, source]) check(lstatSync(path).dev !== destination.dev,
      'separate private recovery volume required');
  }
  return withSupervisorsStopped(roots, async () => withDrainedStores(survivor, (db, stores) => {
    const { budgets, output } = restoreApproved(source, target, review, db);
    const { observations, path } = compareSurvivor(target, db, stores, output.channels);
    writerProbe(path);
    check(budgetEvidence() === review.independentBudgetDigest, 'budget changed during drill');
    checkRecoveryBudget(review, output.captured, Date.now());
    const elapsedMs = performance.now() - start;
    const withinTime = elapsedMs <= budgets.maxRecoveryMs;
    const decision = review.trial.kind === 'private' && withinTime ? 'go-for-review' : 'hold';
    return { ...budgets, decision, kind: review.trial.kind, elapsedMs, withinTime, bytes: output.bytes,
      observations, unresolvedChanges: 0, isolatedWriter: true, restartAuthorized: false };
  }));
}
