// Offline recovery assessment. This module has no launch, transfer or network
// operation. Even a successful comparison cannot authorize real collection.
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
