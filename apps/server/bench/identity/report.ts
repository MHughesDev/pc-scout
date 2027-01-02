import { suiteVersion, syntheticPairs } from './pairs.js';
import { replay, type Trial } from './replay.js';

export function summarize(trials: Trial[], direction: 'forward' | 'reversed') {
  const counts = () => ({ linked: 0, separate: 0, review: 0 });
  const product = { same: counts(), incompatible: counts(), insufficient: counts() };
  const offer = { same: counts(), distinct: counts(), insufficient: counts() };
  let abstentions = 0, advisoryLinks = 0, unsafeAdvisories = 0;
  const reasons = new Map<string, number>();
  for (const trial of trials) {
    const result = trial[direction];
    product[trial.product][result.catalog]++;
    offer[trial.offer][result.grouped ? 'linked' : 'separate']++;
    if (result.catalog === 'review') abstentions++;
    if (result.advisory) {
      advisoryLinks++;
      if (trial.product !== 'same') unsafeAdvisories++;
    }
    for (const reason of result.reasons) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return {
    support: trials.length, product, offer, abstentions, reviewShare: trials.length ? abstentions / trials.length : null,
    falseLinks: product.incompatible.linked, missedLinks: product.same.review + product.same.separate,
    unsupportedLinks: product.insufficient.linked, falseGroups: offer.distinct.linked, missedGroups: offer.same.separate,
    unsupportedGroups: offer.insufficient.linked, advisoryLinks, unsafeAdvisories,
    decisionReasons: Object.fromEntries([...reasons].sort()),
  };
}

export function evaluation() {
  const trials = syntheticPairs().map(replay);
  const report = (rows: Trial[]) => ({
    forward: summarize(rows, 'forward'), reversed: summarize(rows, 'reversed'),
    orderDisagreements: rows.filter(row => row.orderDisagreement).map(row => row.id),
  });
  const grouped = (key: (r: Trial) => string) => Object.fromEntries(
    [...new Set(trials.map(key))].sort().map(k => [k, report(trials.filter(r => key(r) === k))]),
  );
  return {
    suiteVersion, population: 'synthetic', ...report(trials),
    byStratum: grouped(r => r.stratum), byRule: grouped(r => r.stratum + '/' + r.rule),
  };
}
