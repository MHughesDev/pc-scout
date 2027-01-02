import { FitPanel, type Installation } from './HardwareEvidence.js';
import type { ResultRow } from '@pc-scout/core';
import { validatePage } from '../lib/frozen-page.js';
import { useMemo, useState, useRef, useEffect } from 'react';
import { Coverage } from './Coverage.js';
import { ListingCard } from './ListingCard.js';
import type { SearchState } from '../lib/search-state.js';
import { offerPage } from '../lib/offer-groups.js';

export function ResultsView({ state }: { state: SearchState }) {
  return <SearchResults key={state.searchId} state={state} />;
}

function SearchResults({ state }: { state: SearchState }) {
  const depth = state.stats?.depth;
  const pages = state.status === 'done' ? depth?.pages : undefined;
  const [page, setPage] = useState<{ index: number; rows: ResultRow[] }>();
  const [pin, keep] = useState<{ id: string; label: string; index: number }>();
  const [message, notice] = useState('');
  const controller = useRef<AbortController>();
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (page) heading.current?.focus(); }, [page]);
  const index = page?.index ?? 0;
  const last = pages ? Math.ceil(pages.total / pages.size) - 1 : 0;
  const snapshot = useMemo(() => page?.rows ?? (pages ? state.rows.slice(0, pages.size) : state.rows),
    [page, pages, state.rows]);
  async function go(next: number) {
    if (!pages || !state.searchId || next < 0 || next > last) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    notice('Loading page…');
    try {
      const response = await fetch('/api/search/' + encodeURIComponent(state.searchId) + '/stream/pages/' + next,
        {cache:'no-store',signal:request.signal,headers:{'X-Scout-Snapshot':pages.token}});
      if (!response.ok) throw new Error();
      const rows = validatePage(await response.json(), state.searchId, next, pages);
      if (!request.signal.aborted) { setPage({ index: next, rows }); notice(''); }
    } catch {
      if (!request.signal.aborted) notice('Page expired or unavailable. Only the previous page is shown. Run a new search to refresh.');
    }
  }
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [grouped, setGrouped] = useState(true);
  const [installation, update] = useState<Installation>();
  const { rows, count, relations } = useMemo(() => offerPage(snapshot, grouped, state.final),
    [snapshot, grouped, state.final]);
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
      {pages && <section className="status-rail offer-meta" aria-label="Frozen search results">
        <p ref={heading} tabIndex={-1} aria-live="polite">Page {index+1} of {last+1} · Ranked rows {index*pages.size+1}–{index*pages.size+snapshot.length} of {pages.total}</p>
        <nav aria-label="Result pages" style={{display:'flex', flexWrap:'wrap', gap:8}}>
          <button type="button" disabled={!index} onClick={() => go(0)}>First</button>
          <button type="button" disabled={!index} onClick={() => go(index-1)}>Previous</button>
          <button type="button" disabled={index === last} onClick={() => go(index+1)}>Next</button>
          <button type="button" disabled={index === last} onClick={() => go(last)}>Last</button>
        </nav>
        <p>Frozen at search completion. Edited filters apply on the next search. Stock and bids can change.</p>
        <label>Keep a variant <select style={{maxWidth:'100%'}} value={pin?.index === index ? pin.id : ''}
          onChange={e => {
            const option=e.target.selectedOptions[0];
            keep(option?.value ? {id:option.value,label:option.text,index} : undefined);
          }}>
          <option value="">Select an offer on this page</option>
          {snapshot.flatMap(r => 'primary' in r ? r.sources : [r]).map((l,i) =>
            <option key={l.id} value={l.id}>{i+1} · {l.provider.name} · {l.title} · {l.price.amount} {l.price.currency}</option>)}
        </select></label>
        {pin && <p style={{overflowWrap:'anywhere'}}>Kept · {pin.label}{' '}
          {pin.index !== index && <button type="button" onClick={() => go(pin.index)}>Return to page {pin.index+1}</button>}
          <button type="button" onClick={() => keep(undefined)}>Clear selection</button></p>}
        {message && <p role="status">{message}</p>}
      </section>}
      {depth && !pages && depth.outsideSnapshot > 0 && <p role="status">Only the first {state.rows.length} of {depth.groupedRows} ranked rows fit the result snapshot. Narrow your filters.</p>}
      {categories.length > 0 && <FitPanel categories={categories} installation={installation} update={update} />}
      <div className="results-toolbar">
        <div className="view-toggle">
          {(['grid', 'list'] as const).map((key) => (
            <button key={key} aria-pressed={view === key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>
              {key === 'grid' ? 'Grid' : 'List'}
            </button>
          ))}
        </div>
        {(count > snapshot.length || !grouped) && (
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
