import type { SearchQuery } from '@pc-scout/core';
import { SearchPanel } from './components/SearchPanel.js';
import { StatusRail } from './components/StatusRail.js';
import { ResultsView } from './components/ResultsView.js';
import { useSearch } from './hooks/useSearch.js';

export default function App() {
  const { state, run } = useSearch();
  const statusById = Object.fromEntries(Object.values(state.providerStatus).map((s) => [s.providerId, s]));

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">🖥️ PC Scout</div>
        <nav className="top-nav">
          <span className="nav-item active">Search</span>
          <span className="nav-item disabled" title="Coming in v2">Benchmarks</span>
        </nav>
      </header>
      <div className="app-body">
        <aside className="app-sidebar">
          <SearchPanel onSearch={(q: Partial<SearchQuery>) => run(q)} running={state.status === 'running'} />
        </aside>
        <main className="app-main">
          {state.providers.length > 0 && (
            <StatusRail providers={state.providers} statusById={statusById} progress={state.progress} totalKept={state.listings.length} />
          )}
          {state.status === 'error' && <div className="error-banner">Search failed: {state.error}</div>}
          <ResultsView listings={state.listings} groups={state.groups} />
        </main>
      </div>
    </div>
  );
}
