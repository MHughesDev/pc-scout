import { useState } from 'react';
import { Inventory } from './components/Inventory.js';
import type { SearchQuery } from '@pc-scout/core';
import { SearchPanel } from './components/SearchPanel.js';
import { StatusRail } from './components/StatusRail.js';
import { ResultsView } from './components/ResultsView.js';
import { useSearch } from './hooks/useSearch.js';

export default function App() {
  const [inventory, setInventory] = useState(false);
  const { state, run } = useSearch();

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">🖥️ PC Scout</div>
        <nav className="top-nav">
          <button type="button" className={'nav-item' + (inventory ? '' : ' active')} aria-pressed={!inventory} onClick={() => setInventory(false)}>Search</button>
          <button type="button" className={'nav-item' + (inventory ? ' active' : '')} aria-pressed={inventory} onClick={() => setInventory(true)}>Inventory</button>
          <span className="nav-item disabled" title="Coming in v2">Benchmarks</span>
        </nav>
      </header>
      {inventory && <Inventory />}
      <div className="app-body" style={inventory ? { display: 'none' } : undefined}>
        <aside className="app-sidebar">
          <SearchPanel onSearch={(q: Partial<SearchQuery>) => run(q)} running={state.status === 'running'} />
        </aside>
        <main className="app-main">
          {state.mode === 'fixtures' && (
            <div className="demo-banner" role="status">Demo data · Simulated prices and inventory. Seller links are disabled.</div>
          )}
          {state.providers.length > 0 && (
            <StatusRail providers={state.providers} statusById={state.providerStatus} progress={state.progress} totalKept={state.progress.totalKept} />
          )}
          {state.status === 'error' && <div className="error-banner" role="alert">Search failed: {state.error}</div>}
          <ResultsView state={state} />
        </main>
      </div>
    </div>
  );
}
