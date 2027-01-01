import { useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';
import { nextStep, sourceRows, stateNames, type SourceReport, type SourceRow } from '../lib/sources.js';
import './sources.css';

function Source({ row }: { row: SourceRow }) {
  const { activity: a, retail, state } = row;
  return <details className="source-entry">
    <summary>
      <span><b>{row.name}</b><small>{row.category} · {row.regions.join(', ')} {row.listingTypes?.join(', ')}</small></span>
      <span>{stateNames[state]}</span>
      <span className={a?.matches ? 'source-hit' : ''}>{a ? a.matches + ' matching runs' : 'No measured runs'}</span>
    </summary>
    <div>
      <p>{nextStep(row)}</p>
      {retail && <p>Supported routes · {retail.routes.join(', ')} · {retail.currency} · {retail.verification}
        {retail.route && ' · selected ' + retail.route}{retail.reviewedAt && ' · reviewed ' + retail.reviewedAt}</p>}
      {row.id === 'gsa-auctions' && <p>GSA reports the bid for the whole lot and a closing date.
        Clear “Exclude bulk lots”, “Ends within” and the pickup radius to include GSA.</p>}
      {row.settings.length > 0 && state !== 'fixture_only' && state !== 'disabled' && <>
        <p>{row.instructions}</p><p>Server settings · <code>{row.settings.join(', ')}</code></p>
      </>}
      {a && <p>{a.attempts} attempts · {a.requests} requests · {a.cacheHits} cache hits · {a.observed} observations stored · {a.partial} partial · {a.failures} failed</p>}
      <p><code>{row.id}</code> · <a target="_blank" rel="noreferrer"
          href={'https://github.com/MHughesDev/pc-scout/blob/Main/docs/' + row.guide + '.md'}>Setup and limitations ↗</a>
        {retail?.routes.includes('merchant') && <> · <a target="_blank" rel="noreferrer"
          href="https://github.com/MHughesDev/pc-scout/blob/Main/docs/RETAIL_FILES.md">Import a licensed file ↗</a></>}</p>
    </div>
  </details>;
}

export function Sources({ open }: { open: (target: 'market' | 'inventory' | 'benchmarks') => void }) {
  const [report, setReport] = useState<SourceReport>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [region, setRegion] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void readInventory<SourceReport>('/api/source-status', controller.signal)
      .then(data => { if (!controller.signal.aborted) setReport(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [revision]);
  function refresh() {
    setReport(undefined);
    setError(false);
    setRevision(n => n + 1);
  }
  const rows = sourceRows(report?.rows ?? [], query, state, region);
  const regions = [...new Set(report?.rows.flatMap(r => r.regions) ?? [])].filter(s => s !== '*').sort();
  return <main className="sources-view">
    <header><h1>Sources</h1><button type="button" onClick={refresh}>Refresh status</button></header>
    <p>Use the archives without credentials. Checking this page makes no requests to sellers.</p>
    <div className="source-actions">
      <button onClick={() => open('market')}>US price history</button>
      <button onClick={() => open('inventory')}>Inventory and auction history</button>
      <button onClick={() => open('benchmarks')}>Benchmark references</button>
    </div>
    {error && <p role="alert">Could not load local source status. Check the server and refresh.</p>}
    {!report && !error && <p role="status">Reading local configuration…</p>}
    {report && <>
      <div className="source-totals">
        <span>Catalog entries<b>{report.providers}</b></span>
        <span>Enabled adapters<b>{report.liveFetchers}</b></span>
        <span>Configured<b>{report.configured}</b></span>
        <span>With matches · {report.days} days<b>{report.withMatches}</b></span>
      </div>
      <p><strong>{report.mode === 'fixtures' ? 'Demo search' : 'Live search'}</strong> · {report.mode === 'fixtures'
        ? 'Search uses simulated listings. To enable approved sources, set PC_SCOUT_MODE=live on the server and restart.'
        : !report.configured ? 'No adapters are configured. Review permissions and credentials below.'
        : 'Eligibility also depends on region, product and search filters.'}</p>
      <p>Configuration alone cannot establish access or stock. Matching runs completed without cache hits and saved results from a network request.
        Counts exclude demos, imports, lookups and probes. As of {new Date(report.asOfMs).toLocaleString()}.</p>
      <div className="source-filters">
        <label>Find a source<input type="search" placeholder="Store, setting or route" value={query}
          onChange={e => setQuery(e.target.value)} /></label>
        <label>Access or activity<select value={state} onChange={e => setState(e.target.value)}>
          <option value="">All entries</option><option value="matches">With matching runs</option>
          {Object.entries(stateNames).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select></label>
        <label>Region<select value={region} onChange={e => setRegion(e.target.value)}>
          <option value="">All regions</option>{regions.map(s => <option key={s}>{s}</option>)}
        </select></label>
      </div>
      <p role="status">{rows.length} of {report.providers} entries · Expand a source for setup and evidence.</p>
      {rows.map(row => <Source key={row.id} row={row} />)}
      {!rows.length && <button onClick={() => { setQuery(''); setState(''); setRegion(''); }}>Clear filters</button>}
    </>}
  </main>;
}
