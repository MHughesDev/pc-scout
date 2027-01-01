import { FitPanel, type Installation } from './HardwareEvidence.js';
import { useMemo, useState } from 'react';
import { Coverage } from './Coverage.js';
import { ListingCard } from './ListingCard.js';
import type { SearchState } from '../lib/search-state.js';
import { offerPage } from '../lib/offer-groups.js';

export function ResultsView({ state }: { state: SearchState }) {
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [grouped, setGrouped] = useState(true);
  const [installation, update] = useState<Installation>();
  const { rows, count, relations } = useMemo(() => offerPage(state.rows, grouped, state.final),
    [state.rows, grouped, state.final]);
  const categories = [...new Set(rows.flatMap(row => {
    const spec = ('primary' in row ? row.primary : row).specs;
    return spec.kind === 'part' && spec.category ? [spec.category] : [];
  }))];
  if (!rows.length) {
    const message = state.status === 'idle' ? 'Run a search to compare listings.'
      : state.status === 'running' ? 'Checking sources…'
      : state.status === 'error' ? 'This search did not complete.'
      : !state.providers.length ? 'No eligible sources. Check provider availability and credentials.'
      : !state.stats?.providersSucceeded ? 'All selected sources failed. Inspect the source status above.'
      : 'No matching offers. Try different filters or check source availability.';
    return <><Coverage state={state} /><div className="empty-state" role="status">{message}</div></>;
  }
  return (
    <div className="results-view">
      <Coverage state={state} />
      {categories.length > 0 && <FitPanel categories={categories} installation={installation} update={update} />}
      <div className="results-toolbar">
        <div className="view-toggle">
          {(['grid', 'list'] as const).map((key) => (
            <button key={key} aria-pressed={view === key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>
              {key === 'grid' ? 'Grid' : 'List'}
            </button>
          ))}
        </div>
        {count > state.rows.length && (
          <label className="checkbox-row">
            <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group exact matches
          </label>
        )}
        <span className="result-count" role="status">
          {state.status === 'error' ? 'Incomplete · ' : !state.final ? 'Preview · ' : ''}
          {rows.length.toLocaleString()} {rows.length === 1 ? 'result' : 'results'}
          {count > rows.length && ' · ' + count.toLocaleString() + ' source offers'}
        </span>
      </div>
      <div className={view === 'grid' ? 'listing-grid' : 'listing-list'}>
        {rows.map((row) => (
          <ListingCard key={row.id} installation={installation} row={row} view={view} live={state.mode === 'live'}
            relation={relations.get('primary' in row ? row.primary.id : row.id)} />
        ))}
      </div>
    </div>
  );
}
