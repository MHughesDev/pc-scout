import type { SearchState } from '../lib/search-state.js';

const reasons: Record<string, string> = {
  disabled: 'Disabled', needs_credentials: 'Missing or invalid credentials', fixture_only: 'Demo only',
  query_scope: 'Outside search scope', eligibility_error: 'Could not check eligibility', provider_limit: 'Source limit',
};

export function Coverage({ state }: { state: SearchState }) {
  const coverage = state.stats?.coverage;
  if (!coverage) return null;
  const depth = state.stats?.depth;
  const partial = state.stats!.byProvider.filter((p) => p.truncated);
  const cached = state.stats!.byProvider.filter(p => p.quality?.cacheHits);
  const grouped = new Map<string, string[]>();
  for (const source of coverage.skipped) {
    const reason = reasons[source.reason ?? ''] ?? 'Skipped';
    const names = grouped.get(reason) ?? [];
    names.push(source.name);
    grouped.set(reason, names);
  }
  return (
    <details className="status-rail offer-meta">
      <summary>
        {coverage.providersWithOffers} of {coverage.attempted} attempted sources returned {coverage.usableOffers.toLocaleString()} offers
        {state.mode === 'live' && <> across {coverage.liveOfferHosts} listing hosts</>}
        {partial.length > 0 && <> · {partial.length} partial</>}
        {cached.length > 0 && <> · {cached.length} used cached listings</>}
      </summary>
      <p>{coverage.registered} catalog entries · {coverage.eligible} eligible · {coverage.skipped.length} skipped. Counts precede display filters and can include cached results and unknown stock. Ended, withdrawn and wanted listings are excluded.</p>
      {depth && <>
        <p>{depth.normalized} distinct normalized offers · {depth.filteredOut} filtered out · {state.stats!.duplicatesMerged} combined into groups · {depth.groupedRows} ranked rows · {depth.outsideSnapshot} beyond the initial stream.</p>
        <p>{depth.adapterCapped} candidates capped by measured adapters · {depth.withoutCounters} sources without counters · {depth.timeouts} timeouts including {depth.skippedBeforeStart} before start · {depth.partialWithoutTimeout} other partial sources. Unread page sizes are unknown.</p>
      </>}
      {cached.length > 0 && <p><strong>Cached listings</strong> · {cached.map(p => p.name).join(', ')}. These sources may show older prices and did not update inventory.</p>}
      {partial.length > 0 && <p><strong>Incomplete pages</strong> · {partial.map((p) => p.name).join(', ')}</p>}
      {Array.from(grouped, ([reason, names]) => (
        <p key={reason}><strong>{reason} ({names.length})</strong> · {names.join(', ')}</p>
      ))}
    </details>
  );
}
