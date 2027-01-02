import { regionalEdition, type Edition } from './edition.js';

export function regionalChange(prior: Edition, next: Edition, now = Date.now()) {
  const before = regionalEdition(prior, now);
  const after = regionalEdition(next, now);
  if (before.provider !== after.provider || before.observedAt > after.observedAt)
    throw new Error('Different market, supplier or reversed dates');
  const replay = before.observedAt === after.observedAt;
  if (replay && JSON.stringify(before.facts) !== JSON.stringify(after.facts)) throw new Error('Conflicting edition');
  const earlier = new Map(before.facts.map(row => [row.sku, row]));
  let added = 0, withheld = 0, changed = 0, unchanged = 0;
  for (const row of after.facts) {
    const old = earlier.get(row.sku);
    if (!old) { added++; continue; }
    earlier.delete(row.sku);
    if (old.mpn !== row.mpn || old.link !== row.link || old.tax !== row.tax || row.tax === 'unknown') withheld++;
    else if (old.minor !== row.minor) changed++;
    else unchanged++;
  }
  return { region: after.region, currency: after.currency, taxType: after.taxType, from: before.observedAt,
    through: after.observedAt, replay, variants: after.facts.length, knownTax: after.facts.filter(r => r.tax !== 'unknown').length,
    added, absent: earlier.size, withheld, changed, unchanged, additionalObservations: replay ? 0 : after.facts.length };
}
