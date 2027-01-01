import { assessLifecycle, type FreshnessPolicy, type OfferLifecycle } from '@pc-scout/core';
import type { SQLOutputValue } from 'node:sqlite';
import type { Snapshot } from './identity.js';

/** All three readers join runs r, provider_runs p and the optional measured
 * attempt q. An absent quality row must remain unmeasured after an upgrade. */
export const readEvidence = `
  r.started_ms, r.finished_ms, r.outcome, p.state, p.rejected, q.requests, q.cache_hits,
  q.partial, q.unreconciled, q.layout_errors`;

export function storedLifecycle(data: Snapshot, row: Record<string, SQLOutputValue>,
  observedMs: number, now: number, policy: FreshnessPolicy) {
  return assessLifecycle(data, {
    provider: String(row.provider), observedMs, startedMs: Number(row.started_ms), finishedMs: Number(row.finished_ms),
    completed: row.state === 'done' && row.outcome === 'completed' && !row.partial,
    requests: row.requests == null ? null : Number(row.requests),
    cacheHits: row.cache_hits == null ? null : Number(row.cache_hits),
    inconsistent: Boolean(row.unreconciled || row.layout_errors || row.rejected),
  }, now, policy);
}

export function comparable(a: Snapshot, b: Snapshot) {
  // Provider and external listing ID are already scoped by the offer key.
  // A relist, selected variant, revised terms or changed currency starts a new series.
  const identity = (s: Snapshot) => JSON.stringify([
    s.kind, s.category, s.title, s.url, s.condition, s.listingType, s.identifiers,
    s.region, s.country, s.postedAt, s.price.currency, s.isLot, s.lotSize,
    s.buyerPremium, s.buyerPremiumPercent, s.pickupTerms, s.warrantyTerms, s.damageNotes,
  ]);
  return identity(a) === identity(b);
}

export function trustworthyRead(lifecycle: OfferLifecycle) {
  return ['verified_active', 'unavailable', 'removed'].includes(lifecycle.state)
    || lifecycle.evidence === 'missing_signal';
}
