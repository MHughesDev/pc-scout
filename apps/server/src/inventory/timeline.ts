import type { DatabaseSync } from 'node:sqlite';
import type { FreshnessPolicy } from '@pc-scout/core';
import { prices } from '../valuation/inputs.js';
import { comparable, readEvidence, storedLifecycle, trustworthyRead } from './freshness.js';
import { conflicts, identityOf, type Snapshot } from './identity.js';

const LIMIT = 2048;
const priceKinds = ['ask', 'bid', 'buy_now'] as const;
type PriceKind = typeof priceKinds[number];
type Boundary = 'history_limit' | 'new_series' | 'time_tie';

export interface Timeline {
  offerId: number;
  observationId: number;
  publishedMs: number | null;
  capturedMs: number | null;
  lastVerifiedMs: number | null;
  lastStockSignalMs: number | null;
  availabilityChangedMs: number | null;
  priceChangedMs: Record<PriceKind, number | null>;
  considered: number;
  verified: number;
  boundary: Boundary | null;
}

/** Compute from retained snapshots in observation order. No clock can be advanced by
 * insert order, failed runs, stale historical cache records or maintenance jobs.
 * One indexed statement pins the latest row and history to the same WAL snapshot. */
export function timeline(db: DatabaseSync, offerId: number, now: number, policy: FreshnessPolicy, limit = LIMIT): Timeline | undefined {
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMIT) throw new RangeError('Invalid timeline depth');
  const rows = db.prepare(`
    SELECT o.provider, s.id, s.observed_ms, s.snapshot, ${readEvidence}
    FROM observations s JOIN offers o ON o.id = s.offer_id
      JOIN runs r ON r.id = s.run_id
      LEFT JOIN provider_runs p ON p.run_id = s.run_id AND p.provider = o.provider
      LEFT JOIN provider_quality q ON q.run_id = s.run_id AND q.provider = o.provider
    WHERE s.offer_id = ? ORDER BY s.observed_ms DESC, s.id DESC LIMIT ?
  `).iterate(offerId, limit + 1);

  let result: Timeline | undefined;
  let latest: Snapshot | undefined;
  let stock: { time: number; state: string } | undefined;
  const newer: Partial<Record<PriceKind, { time: number; currency: string; amount: number }>> = {};
  // Delay accepting a point until the next row proves its timestamp unique.
  let pending: { time: number; accept: () => void } | undefined;
  for (const row of rows) {
    const time = Number(row.observed_ms);
    if (result && pending?.time === time) {
      result.boundary = 'time_tie';
      return result;
    }
    pending?.accept();
    if (result && result.considered >= limit) {
      result.boundary = 'history_limit';
      return result;
    }

    const data = JSON.parse(String(row.snapshot)) as Snapshot;
    if (!result) {
      latest = data;
      const published = data.postedAt ? Date.parse(data.postedAt) : NaN;
      const capturedMs = time >= 0 && time <= now ? time : null;
      result = {
        offerId, observationId: Number(row.id), capturedMs,
        publishedMs: capturedMs != null && published >= 0 && published <= time ? published : null,
        lastVerifiedMs: null, lastStockSignalMs: null, availabilityChangedMs: null,
        priceChangedMs: { ask: null, bid: null, buy_now: null },
        considered: 0, verified: 0, boundary: null,
      };
    } else if (!latest?.specs || !data.specs || !Array.isArray(latest.flags) || !Array.isArray(data.flags) ||
               !comparable(latest, data) || conflicts(identityOf(latest), identityOf(data))) {
      // Earlier snapshots can predate variant metadata. Leave their prices
      // pageable without treating them as proof of a comparable variant.
      result.boundary = 'new_series';
      return result;
    }
    const clocks = result;
    pending = { time, accept() {
      clocks.considered++;
      // Assess the evidence when the run completed. Its stock status today is
      // evaluated separately by the inventory lifecycle, never by these clocks.
      const finished = Number(row.finished_ms);
      const lifecycle = storedLifecycle(data, row, time, finished, policy);
      if (finished > now || !trustworthyRead(lifecycle)) return;
      clocks.verified++;
      clocks.lastVerifiedMs ??= time;
      if (lifecycle.evidence !== 'missing_signal') {
        clocks.lastStockSignalMs ??= time;
        if (stock && stock.state !== lifecycle.state) clocks.availabilityChangedMs ??= stock.time;
        stock = { time, state: lifecycle.state };
      }
      const point = prices(data);
      for (const kind of priceKinds) {
        const price = point[kind], prior = newer[kind];
        if (!price) continue;
        if (prior && prior.currency === price.currency && prior.amount !== price.amount) {
          clocks.priceChangedMs[kind] ??= prior.time;
        }
        newer[kind] = { time, ...price };
      }
    } };
  }
  pending?.accept();
  return result;
}
