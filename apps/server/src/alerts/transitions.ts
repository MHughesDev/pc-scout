import { comparable, trustworthyRead } from '../inventory/freshness.js';
import { conflicts, identityOf, type Snapshot } from '../inventory/identity.js';
import type { Sample } from './rules.js';

export function sameSeries(a: Snapshot, b: Snapshot) {
  return !!(a.specs && b.specs && Array.isArray(a.flags) && Array.isArray(b.flags)) &&
    comparable(a, b) && !conflicts(identityOf(a), identityOf(b));
}

/** Both samples come from measured scheduled attempts. A missing result is
 * deliberately absent from this function. Neither a bid nor a miss proves sale. */
export function transition(current: Sample, prior?: Sample, shipped = false) {
  if (!trustworthyRead(current.lifecycle) || (prior && current.time <= prior.time)) return;
  const same = !!prior && sameSeries(current.data, prior.data);
  const was = same ? prior?.lifecycle.state : undefined;
  const state = current.lifecycle.state;
  const stock = current.lifecycle.evidence === 'explicit_discontinuation' ? 'discontinued'
    : state === 'removed' ? 'removed'
    : state === 'unavailable' ? 'unavailable'
    : state === 'verified_active' ? was === 'unavailable' || was === 'removed' ? 'restocked' : 'active'
    : 'unknown';
  const price = (s: Snapshot) => s.listingType === 'fixed' && !s.isLot && !s.lotSize &&
    !s.buyerPremium && !s.buyerPremiumPercent && !s.flags.includes('bundle') ?
    shipped ? s.delivered : s.price : undefined;
  const before = prior && same && was !== 'unavailable' && was !== 'removed' ? price(prior.data) : undefined;
  const after = state !== 'unavailable' && state !== 'removed' ? price(current.data) : undefined;
  const movement = !before || !after || before.currency !== after.currency ? 'unknown'
    : before.amount > after.amount ? 'down' : before.amount < after.amount ? 'up' : 'unchanged';
  return { same, stock, movement } as const;
}
