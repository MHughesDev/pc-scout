import { useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';
import {
  ageLabel, matchAge, nextStep, outcomes, sourceRows, stateNames, type SourceReport, type SourceRow,
} from '../lib/sources.js';
import './sources.css';

function Source({ row, report }: { row: SourceRow; report: SourceReport }) {
  const { asOfMs, days, lookbackDays, limited } = report;
  const age = matchAge(row.activity, asOfMs);
  const period = limited ? 'the sample' : lookbackDays + ' days';
  const { activity: a, retail, state } = row;
  const matched = a?.lastNetworkMatchMs;
  const eligible = state === 'ready' && report.mode === 'live';
  return <details className="source-entry">
    <summary>
      <span><b>{row.name}</b><small>{row.category} · {row.regions.join(', ')} {row.listingTypes?.join(', ')}</small></span>
      <span>{stateNames[state]}{a && <small>{a.matches} of {a.attempts} attempts matched · {days} days</small>}</span>
      <span className={age === 'stale' ? 'source-stale' : age === 'recent' && a?.lastOutcome === 'matched' ? 'source-hit' : ''}>
        {a ? <>
          {outcomes[a.lastOutcome][0]} · {ageLabel(a.lastAttemptMs, asOfMs)}
          <small>{matched == null ? 'No network match in ' + period
            : (age === 'stale' ? 'Stale match' : 'Last match') + ' · ' + ageLabel(matched, asOfMs)}</small>
        </> : 'No measured runs in ' + period}
      </span>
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
      {a ? <>
        <p><strong>Last attempt</strong> · {new Date(a.lastAttemptMs).toLocaleString()} · {outcomes[a.lastOutcome][0]}
          {a.lastPartial && a.lastOutcome !== 'partial' && ' · partial scan'}
          {a.lastCached && a.lastOutcome !== 'cached' && ' · included cached pages'}<br />
          <strong>Last network match</strong> · {matched == null ? 'None in ' + period : new Date(matched).toLocaleString()}</p>
        {eligible && <p>{age === 'stale' && a.lastOutcome === 'matched'
          ? 'The last match is at least 24 hours old. Check the saved search schedule or run a targeted live search.'
          : outcomes[a.lastOutcome][1]}</p>}
        <p><strong>{limited ? 'Sampled totals' : 'Totals'} · {days} days</strong> · {a.attempts} attempts · {a.matches} matching runs · {a.requests} requests · {a.observed} observations stored<br />
          {a.cached} runs with cache hits ({a.cacheHits} hits) · {a.empty} empty · {a.partial} partial · {a.failures} failed</p>
      </> : eligible && <p>Try one targeted search in a supported region. Check that the source was selected and a live attempt started.</p>}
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
  const [evidence, setEvidence] = useState('');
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
  const rows = report ? sourceRows(report.rows, query, state, region, evidence, report.asOfMs) : [];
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
        Counts exclude demos, imports, lookups and probes. Last attempts and matches cover {report.lookbackDays} days.
        A match is stale at 24 hours. As of {new Date(report.asOfMs).toLocaleString()}.</p>
      {report.limited && <p role="alert">Showing only the latest {report.attemptLimit.toLocaleString()} measured attempts.
        Counts are lower bounds. Older attempts and matches may be missing.</p>}
      <div className="source-filters">
        <label>Find a source<input type="search" placeholder="Store, setting or route" value={query}
          onChange={e => setQuery(e.target.value)} /></label>
        <label>Access<select value={state} onChange={e => setState(e.target.value)}>
          <option value="">All entries</option>
          {Object.entries(stateNames).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select></label>
        <label>Activity<select value={evidence} onChange={e => setEvidence(e.target.value)}>
          <option value="">All activity</option>
          <option value="recent">Match under 24 h</option>
          <option value="matches">Match in {report.days} days</option>
          <option value="stale">Last match stale</option>
          <option value="miss">Latest run did not qualify</option>
          <option value="missing">Attempted without a match</option>
          <option value="unmeasured">No measured attempts</option>
        </select></label>
        <label>Region<select value={region} onChange={e => setRegion(e.target.value)}>
          <option value="">All regions</option>{regions.map(s => <option key={s}>{s}</option>)}
        </select></label>
      </div>
      <p role="status">{rows.length} of {report.providers} entries · Expand a source for setup and evidence.</p>
      {rows.map(row => <Source key={row.id} row={row} report={report} />)}
      {!rows.length && <button onClick={() => { setQuery(''); setState(''); setRegion(''); setEvidence(''); }}>Clear filters</button>}
    </>}
  </main>;
}
