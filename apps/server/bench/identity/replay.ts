import { dedupeListings, normalizeListing, relatedOffers, type Listing } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../../src/inventory/ledger.js';
import type { Pair } from './pairs.js';

const start = Date.UTC(2026, 1, 1);

function record(listing: Listing): CollectionRun {
  const id = listing.provider.id;
  return {
    id, startedMs: start, finishedMs: start + 2, mode: 'live', kind: listing.kind, outcome: 'completed',
    providers: [{ providerId: id, name: id, tier: 'T4', cost: 'free_open', state: 'done',
      pages: 1, elapsedMs: 2, fetched: 1, kept: 1, rawReceived: 1 }],
    batches: new Map([[id, [listing]]]),
  };
}

// Never open the operator ledger. One fresh database per direction prevents
// key pollution across examples, including reused GTINs in the controls.
function observe(pair: Pair, reverse: boolean) {
  const listings = (['left', 'right'] as const).map(id => {
    const listing = normalizeListing(pair[id], {
      provider: { id, tier: 'T4', name: id, region: 'US' }, kind: 'part',
    });
    if (!listing) throw new Error('Invalid identity fixture');
    listing.fetchedAt = new Date(start).toISOString();
    return listing;
  });
  if (reverse) listings.reverse();
  const db = new Ledger(':memory:', new Set(['left', 'right']));
  try {
    for (const listing of listings) {
      if (db.record(record(listing)).observed !== 1) throw new Error('Observation excluded');
    }
    const { offers, observations } = db.summary();
    if (offers !== 2 || observations !== 2) throw new Error('Lost seller history');
    const [first, second] = [1, 2].map(id => db.catalog.decisions(id)[0]!);
    const linked = first!.productId !== null && first!.productId === second!.productId;
    const review = first!.productId === null || second!.productId === null;
    const session = dedupeListings(listings);
    const grouped = session.groups.length === 1;
    if (session.singletons.length + (session.groups[0]?.sources.length ?? 0) !== 2) throw new Error('Lost session source');
    return {
      catalog: linked ? 'linked' : review ? 'review' : 'separate',
      reasons: [String(first!.reason), String(second!.reason)].sort(),
      grouped, advisory: relatedOffers(listings).get(listings[0]!.id)?.kind ?? null,
    } as const;
  } finally {
    db.close();
  }
}

export function replay(pair: Pair) {
  const forward = observe(pair, false), reversed = observe(pair, true);
  const { id, stratum, rule, product, offer } = pair;
  return {
    id, stratum, rule, product, offer, forward, reversed,
    orderDisagreement: forward.catalog !== reversed.catalog || forward.grouped !== reversed.grouped ||
      forward.advisory !== reversed.advisory,
  };
}
export type Trial = ReturnType<typeof replay>;
