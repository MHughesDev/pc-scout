// Offline recovery assessment. This module has no launch, transfer or network
// operation. Even a successful comparison cannot authorize real collection.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { restoreSet } from './backup-set.js';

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
      db.prepare('SELECT 1 FROM budget_rules WHERE id=1 AND clock<=?').get(Date.now()) &&
      !db.prepare('SELECT 1 FROM budget_slots WHERE dispatched NOT IN (0,2)').get(),
    'unresolved dispatch or invalid budget');
    return rows(db, ['SELECT * FROM budget_rules ORDER BY id', 'SELECT * FROM budget_slots ORDER BY token',
      'SELECT * FROM budget_pauses ORDER BY scope,label', 'SELECT * FROM budget_counts ORDER BY channel,scope,outcome']);
  } finally { db.close(); }
}

function restoreApproved(source: string, target: string, review: RecoveryReview) {
  const receipt = join(source, 'set.json');
  check(compareFile(receipt).size <= 32 * 1024 * 1024, 'oversize receipt');
  const data = readFileSync(receipt);
  check(createHash('sha256').update(data).digest('hex') === review.latestApprovedDigest,
    'stale backup receipt');
  const { captured } = JSON.parse(data.toString('utf8'));
  const budgets = checkRecoveryBudget(review, captured, Date.now());
  check(budgetEvidence() === review.independentBudgetDigest, 'changed budget authority');
  for (const file of [process.env.PC_SCOUT_BUDGET_DB, process.env.PC_SCOUT_ARCHIVE_WITNESS]) {
    if (file) check(!file.startsWith(source + sep) && !file.startsWith(target + sep),
      'independent authorities required');
  }
  const output = restoreSet(source, target, review.latestApprovedDigest);
  check(output.captured === captured && !output.collectionEnabled && output.matchedBeforePause,
    'wrong recovery cutoff');
  return { budgets, output };
}

export function restoreDrill(source: string, target: string, review: RecoveryReview) {
  const { budgets, output } = restoreApproved(source, target, review);
  return { ...budgets, decision: 'hold', bytes: output.bytes, elapsedMs: output.elapsedMs,
    restartAuthorized: false };
}
