import { unavailableOffer } from '@pc-scout/core';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProviderQuality, ProviderResult, QualityReason } from '@pc-scout/core';

type Counts = Omit<ProviderQuality, 'sourceRows' | 'unavailable'>;
const active = new AsyncLocalStorage<Counts>();

/** Keep the counter scope local to a single concurrent provider invocation.
 * Only numeric counts and fixed codes enter the store. Snapshot by value so
 * late work after a deadline cannot mutate a completed run. */
export function startProviderQuality() {
  const counts: Counts = {
    requests: 0, cacheHits: 0, extractionRejected: 0, duplicates: 0,
    capped: 0, layoutErrors: 0, reasons: {},
  };
  return {
    run<T>(fn: () => T): T {
      return active.run(counts, fn);
    },
    snapshot(result?: ProviderResult): ProviderQuality {
      const { extractionRejected, duplicates, capped, layoutErrors } = counts;
      const reasons = { ...counts.reasons };
      const raw = result?.rawReceived ?? ((result?.listings.length ?? 0) + (result?.rejected ?? 0));
      // Custom providers may report normalized rejects without supplying a reason.
      const assigned = Object.values(reasons).reduce((sum, n) => sum + n, 0);
      const unknown = extractionRejected + layoutErrors + (result?.rejected ?? 0) - assigned;
      if (unknown > 0) reasons.normalization_failed = (reasons.normalization_failed ?? 0) + unknown;
      return {
        ...counts, reasons,
        sourceRows: extractionRejected + duplicates + capped + raw,
        unavailable: result?.listings.filter(unavailableOffer).length ?? 0,
      };
    },
  };
}

export function countQuality(key: 'requests' | 'retryRequests' | 'successfulRequests' | 'cacheHits' | 'policyCacheHits' | 'duplicates' | 'capped', n = 1) {
  const counts = active.getStore();
  if (counts) counts[key] = (counts[key] ?? 0) + n;
}

function addReason(counts: Counts, reason: QualityReason, n = 1) {
  counts.reasons[reason] = (counts.reasons[reason] ?? 0) + n;
}

/** A candidate excluded before reaching the shared normalizer. */
export function rejectRow(reason: QualityReason, n = 1): undefined {
  const counts = active.getStore();
  if (counts) {
    counts.extractionRejected += n;
    addReason(counts, reason, n);
  }
}

export function rejectNormalization(reason: QualityReason) {
  const counts = active.getStore();
  if (counts) addReason(counts, reason);
}

export function invalidLayout(message: string, reason: 'unsupported_layout' | 'parse_drift' = 'unsupported_layout'): never {
  const counts = active.getStore();
  if (counts) {
    counts.layoutErrors++;
    addReason(counts, reason);
  }
  throw new Error(message);
}
