import type { ProviderPlanEntry, ProviderRunStatus } from '@pc-scout/core';

const STATE_ICON: Record<string, string> = {
  queued: '⏳', fetching: '↻', parsing: '↻', done: '✓', error: '✕', timeout: '⏱',
  rate_limited: '⚠', needs_credentials: '🔑', not_applicable: '–', circuit_open: '⛔', skipped: '–', disabled: '–',
};

const STATE_CLASS: Record<string, string> = {
  queued: 'st-queued', fetching: 'st-active', parsing: 'st-active', done: 'st-done',
  error: 'st-error', timeout: 'st-error', rate_limited: 'st-warn', needs_credentials: 'st-warn',
  not_applicable: 'st-muted', circuit_open: 'st-error', skipped: 'st-muted', disabled: 'st-muted',
};

export function StatusRail({
  providers, statusById, progress, totalKept,
}: {
  providers: ProviderPlanEntry[];
  statusById: Record<string, ProviderRunStatus>;
  progress: { done: number; total: number; elapsedMs: number };
  totalKept: number;
}) {
  if (!providers.length) return null;
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="status-rail">
      <div className="status-summary">
        <strong>{totalKept.toLocaleString()}</strong> matching offers ·{' '}
        <strong>{progress.done}/{progress.total}</strong> sources ·{' '}
        {(progress.elapsedMs / 1000).toFixed(1)}s
        <div className="progress-track"><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="provider-chips">
        {providers.map((p) => {
          const st = statusById[p.providerId];
          const state = st?.state ?? 'queued';
          return (
            <div key={p.providerId} className={`provider-chip ${STATE_CLASS[state] ?? ''}`} title={st?.error ?? (st ? `${st.kept} matched of ${st.fetched} fetched · ${st.elapsedMs} ms` : state)}>
              <span className="pc-icon">{STATE_ICON[state] ?? '?'}</span>
              <span className="pc-name">{p.name}</span>
              {st && st.kept > 0 && <span className="pc-count">{st.kept}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
