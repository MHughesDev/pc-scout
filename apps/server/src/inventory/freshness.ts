import { assessLifecycle, type FreshnessPolicy } from '@pc-scout/core';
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
