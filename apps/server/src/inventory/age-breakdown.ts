import type { FreshnessPolicy, OfferLifecycle, VerificationCompliance } from '@pc-scout/core';

export function compliance(): VerificationCompliance {
  return {
    eligible: 0, compliant: 0, overdue: 0, inconclusive: 0,
    excluded: { file: 0, inactive: 0, invalidTime: 0, noTarget: 0 }, targets: {},
  };
}

/** One current listing. Reuse the exact market, window, deadline and stock
 * decision evaluated by Inventory, but never infer an operator target from
 * the default display timeout. An inconclusive read stays in the denominator. */
export function countVerification(result: VerificationCompliance, provider: string,
  format: string, life: OfferLifecycle, policy: FreshnessPolicy) {
  if (provider.startsWith('import-')) result.excluded.file++;
  else if (life.evidence === 'invalid_time') result.excluded.invalidTime++;
  else if (format === 'wanted' || life.state === 'ended' || life.state === 'removed' ||
           life.state === 'unavailable') result.excluded.inactive++;
  else if (!policy.has('@' + provider.toLowerCase()) && !policy.has(life.region) && !policy.has('*')) {
    result.excluded.noTarget++;
  } else {
    result.eligible++;
    result.targets[life.windowMinutes] = (result.targets[life.windowMinutes] ?? 0) + 1;
    if (life.state === 'verified_active') result.compliant++;
    else if (life.state === 'stale') result.overdue++;
    else result.inconclusive++;
  }
}
