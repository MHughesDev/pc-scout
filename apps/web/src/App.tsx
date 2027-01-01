import { Specifications } from './components/Specifications.js';
import './components/energy.css';
import { Sources } from './components/Sources.js';
import { observedAt, readInventory } from './lib/inventory.js';
import { Market } from './components/Market.js';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Inventory } from './components/Inventory.js';
import type { SearchQuery } from '@pc-scout/core';
import { SearchPanel } from './components/SearchPanel.js';
import { StatusRail } from './components/StatusRail.js';
import { ResultsView } from './components/ResultsView.js';
import { useSearch } from './hooks/useSearch.js';

const DataHealthView = lazy(() => import('./components/DataHealth.js').then(module => ({ default: module.DataHealthView })));
const Benchmarks = lazy(() => import('./components/Benchmarks.js').then(module => ({ default: module.Benchmarks })));

const tabs = [['market', 'Market'], ['search', 'Search'], ['inventory', 'Inventory'], ['specifications', 'Specifications'], ['benchmarks', 'Benchmarks'], ['sources', 'Sources'], ['health', 'Data health']] as const;

export default function App() {
  const [view, setView] = useState<(typeof tabs)[number][0]>('market');
  const { state, run } = useSearch();
  const [mode, setMode] = useState<'fixtures' | 'live'>();
  useEffect(() => {
    if (view !== 'search' || state.mode) return;
    const controller = new AbortController();
    void readInventory<{ mode: 'fixtures' | 'live' }>('/api/health', controller.signal)
      .then(data => { if (!controller.signal.aborted) setMode(data.mode); })
      .catch(() => { if (!controller.signal.aborted) setMode(undefined); });
    return () => controller.abort();
  }, [view, state.mode]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">🖥️ PC Scout</div>
        <nav className="top-nav">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" className={'nav-item' + (view === id ? ' active' : '')}
              aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>
          ))}
        </nav>
      </header>
      {view === 'health' && <Suspense fallback={<p role="status">Loading data health…</p>}>
        <DataHealthView open={setView} />
      </Suspense>}
      {view === 'sources' && <Sources open={setView} />}
      {view === 'market' && <Market />}
      {view === 'specifications' && <Specifications />}
      {view === 'inventory' && <Inventory />}
      {view === 'benchmarks' && <Suspense fallback={<p role="status">Loading benchmark sample…</p>}>
        <Benchmarks />
      </Suspense>}
      <div className="app-body" style={view !== 'search' ? { display: 'none' } : undefined}>
        <aside className="app-sidebar">
          <SearchPanel onSearch={(q: Partial<SearchQuery>) => run(q)} running={state.status === 'running'} />
        </aside>
        <main className="app-main">
          {(state.mode ?? mode) === 'fixtures' && (
            <div className="demo-banner" role="status">Demo data · Simulated prices and inventory. Seller links are disabled.{' '}
              <button type="button" onClick={() => setView('sources')}>Check sources</button></div>
          )}
          {state.providers.length > 0 && (
            <StatusRail providers={state.providers} statusById={state.providerStatus} progress={state.progress} totalKept={state.progress.totalKept} />
          )}
          {state.status === 'error' && <div className="error-banner" role="alert">Search failed: {state.error}</div>}
          {state.mode === 'live' && state.stats?.fxAsOf !== undefined && (
            <p className="exchange-note">{state.stats.fxAsOf === null
              ? 'No recent exchange rates. Price limits and sorting can compare only the requested currency.'
              : 'Approximate currency conversions use rates published ' + observedAt(state.stats.fxAsOf) + '.'}</p>
          )}
          <ResultsView state={state} />
        </main>
      </div>
      {(view === 'inventory' || view === 'benchmarks' || (view === 'search' && (state.mode ?? mode) === 'live')) && (
        <footer className="exchange-credit">
          <a href="https://www.exchangerate-api.com" rel="noreferrer" target="_blank">Rates By Exchange Rate API</a>
          {' · '}Currency estimates are for comparison only.
        </footer>
      )}
    </div>
  );
}
