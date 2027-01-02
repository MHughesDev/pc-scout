import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRecoveryBudget, type RecoveryReview } from '../src/host/recovery-check.js';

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
