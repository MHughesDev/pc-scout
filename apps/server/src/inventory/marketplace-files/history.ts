import { marketplaceEdition, type MarketplaceFile } from './edition.js';

export function marketplaceChanges(a: MarketplaceFile, b: MarketplaceFile, now = Date.now()) {
  const older = marketplaceEdition(a, now), newer = marketplaceEdition(b, now);
  if (older.source !== newer.source || older.supplier !== newer.supplier || older.observedAt > newer.observedAt)
    throw new Error('Different scope or reversed acquisition time');
  const replay = older.observedAt === newer.observedAt;
  if (replay && JSON.stringify(older.facts) !== JSON.stringify(newer.facts)) throw new Error('Changed edition');
  const offers = new Map(older.facts.map(r => [r.key,r]));
  const pairs = new Map(older.facts.map(r => [r.pair,r]));
  const valid = new Set(older.facts.filter(r => r.cents !== null).map(r => r.pair));
  let reused = 0, entered = 0, changed = 0, unchanged = 0, previouslyConditional = 0, retained = 0;
  for (const row of newer.facts) {
    const before = offers.get(row.key);
    if ((before && (before.pair !== row.pair || before.parent !== row.parent || before.selected !== row.selected)) ||
        (pairs.has(row.pair) && pairs.get(row.pair)!.key !== row.key)) {
      reused++;
      continue;
    }
    if (row.cents === null) continue;
    valid.add(row.pair);
    retained++;
    if (!before) entered++;
    else if (before.cents === null) previouslyConditional++;
    else if (before.cents === row.cents) unchanged++;
    else changed++;
  }
  return { source:older.source, from:older.observedAt, through:newer.observedAt, replay, uniqueSellerChildren:valid.size,
    earlierEligible:older.accepted, laterEligible:retained, additionalDatedAsks:replay ? 0 : retained,
    reused, entered, changed, unchanged, previouslyConditional, earlierExclusions:older.reasons,
    laterExclusions:newer.reasons };
}
