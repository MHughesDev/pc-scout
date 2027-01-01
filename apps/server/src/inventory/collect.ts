import type { Listing, ProviderRunStatus, SearchEvent } from '@pc-scout/core';
import type { Ledger, CollectionRun } from './ledger.js';

/**
 * Capture each provider's normalized data, before any user-specific filters, scoring or grouping.
 * The delivery stream is disposable. A run commits once when the engine reaches a terminal state.
 */
export function collectRun(
  ledger: Pick<Ledger, 'record'>,
  start: Pick<CollectionRun, 'id' | 'kind' | 'mode' | 'startedMs'>,
  onFailure: () => void,
) {
  const batches = new Map<string, Listing[]>();
  const statuses = new Map<string, ProviderRunStatus>();
  let finished = false;
  return (event: SearchEvent) => {
    if (start.mode !== 'live' || finished) return;
    if (event.type === 'provider.status') statuses.set(event.status.providerId, event.status);
    if (event.type === 'results.batch' && event.providerId !== '__final__') {
      const batch = batches.get(event.providerId) ?? [];
      for (const row of event.listings) batch.push(row);
      batches.set(event.providerId, batch);
    }
    if (event.type !== 'search.completed' && !(event.type === 'search.error' && event.fatal)) return;
    finished = true;
    const providers = event.type === 'search.completed' ? event.stats.byProvider : [...statuses.values()];
    try {
      return ledger.record({
        ...start, providers, batches, finishedMs: Date.now(),
        outcome: event.type === 'search.completed' ? 'completed' : 'error',
      });
    } catch {
      onFailure();
      return { status: 'failed' as const, observed: 0, rejected: 0 };
    } finally {
      batches.clear();
      statuses.clear();
    }
  };
}
