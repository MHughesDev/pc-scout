import type { Listing, ProviderRunStatus, SearchEvent } from '@pc-scout/core';
import type { Ledger, CollectionRun } from './ledger.js';

/**
 * Capture each provider's normalized data, before any user-specific filters, scoring or grouping.
 * The delivery stream is disposable. A run commits once when the engine reaches a terminal state.
 */
export function collectRun(
  ledger: Pick<Ledger, 'record'> & Partial<Pick<Ledger, 'beginStage'>>,
  start: Pick<CollectionRun, 'id' | 'kind' | 'mode' | 'startedMs'>,
  onFailure: () => void,
) {
  const batches = new Map<string, Listing[]>();
  const statuses = new Map<string, ProviderRunStatus>();
  let finished = false, failed = false, buffered = 0;
  let stage: ReturnType<Ledger['beginStage']> | undefined;
  return (event: SearchEvent) => {
    if (start.mode !== 'live' || finished) return;
    if (event.type === 'provider.status') statuses.set(event.status.providerId, event.status);
    if (event.type === 'results.batch' && event.providerId !== '__final__') {
      if (failed) return;
      try {
        if (!stage && buffered + event.listings.length > 500 && ledger.beginStage) {
          stage = ledger.beginStage(start);
          for (const [source, rows] of batches) stage.append(source, rows);
          batches.clear();
        }
        if (stage) stage.append(event.providerId, event.listings);
        else {
          const batch = batches.get(event.providerId) ?? [];
          for (const row of event.listings) batch.push(row);
          buffered += event.listings.length;
          batches.set(event.providerId, batch);
        }
      } catch {
        failed = true;
        batches.clear();
        stage?.close();
      }
    }
    if (event.type !== 'search.completed' && !(event.type === 'search.error' && event.fatal)) return;
    finished = true;
    const providers = event.type === 'search.completed' ? event.stats.byProvider : [...statuses.values()];
    try {
      if (failed) throw new Error('Incomplete stage');
      const end = { providers, finishedMs: Date.now(),
        outcome: event.type === 'search.completed' ? 'completed' as const : 'error' as const };
      return stage ? stage.complete(end) : ledger.record({ ...start, ...end, batches });
    } catch {
      onFailure();
      return { status: 'failed' as const, observed: 0, rejected: 0 };
    } finally {
      stage?.close();
      batches.clear();
      statuses.clear();
    }
  };
}
