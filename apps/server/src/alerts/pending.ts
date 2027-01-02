import type { Snapshot } from '../inventory/identity.js';
import { sameSeries } from './transitions.js';
import type { Change, Sample } from './rules.js';

// Keep queue state in the existing per-search, per-offer event. The original
// sample, price and deadline stay immutable through delivery and withdrawal.
export type Event = Change & {
  decision?: number;
  revision?: number;
  searchRevision?: number;
  status?: 'queued' | 'delivered' | 'retracted' | 'suppressed';
  reason?: string;
  processedMs?: number;
};

export function queue(change: Change, decision: number, revision: number, searchRevision: number, now: number): Event {
  return { ...change, decision, revision, searchRevision, ...(change.due > now ? { status: 'queued' } as const :
    { status: 'delivered', processedMs: now } as const) };
}

export function changed(event: Event, original: Snapshot | undefined, current: Sample, decision: number, revision: number, searchRevision: number) {
  if (event.revision !== revision || event.searchRevision !== searchRevision) return 'policy_changed';
  if (event.decision !== decision) return 'identity_corrected';
  if (!original) return 'baseline_removed';
  if (!current.matched) return 'no_longer_matches';
  if (current.lifecycle.state === 'removed' || current.lifecycle.state === 'unavailable') {
    return current.lifecycle.evidence;
  }
  if (!sameSeries(original, current.data)) return 'identity_changed';
  if (original.endsAt !== current.data.endsAt || original.endsOn !== current.data.endsOn) return 'deadline_changed';
  if (event.kind === 'restock' && current.lifecycle.state !== 'verified_active') return 'stock_unconfirmed';
  if (event.basis === 'item' || event.basis === 'shipped') {
    const currentPrice = event.basis === 'item' ? current.data.price : current.data.delivered;
    if (!currentPrice || currentPrice.currency !== event.currency || currentPrice.amount !== event.amount) return 'price_changed';
  }
}
