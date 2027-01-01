import { BlenderArchive, VideoResults } from "./PublishedBenchmarks.js";
import { useEffect, useMemo, useState } from 'react';
import { observedAt, readInventory } from '../lib/inventory.js';
import { blender, snapshotDate } from '../lib/blender.js';
import { efficiencyLabel, referenceResults, type BenchmarkReport, type BenchmarkRow } from '../lib/benchmarks.js';
import './benchmarks.css';

const versions = [...new Set(blender.map(r => r.version))].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
const number = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 6 });

function Reference() {
  const [search, setSearch] = useState('');
  const [version, setVersion] = useState('');
  const [offset, setOffset] = useState(0);
  const rows = useMemo(() => referenceResults(search, version), [search, version]);
  const pageSize = 40;
  const visible = rows.slice(offset, offset + pageSize);
  return (
    <section aria-labelledby="blender-heading">
      <h2 id="blender-heading">Blender Open Data</h2>
      <p>Selected public submissions from the {snapshotDate} snapshot under <a href="https://opendata.blender.org/download/" target="_blank" rel="noopener noreferrer">CC0</a>.
        Each score adds samples per minute across Monster, Junkshop and Classroom on one device.
        Versions, systems and configurations vary. These scores stay outside the price rankings.</p>
      <div className="bench-controls">
        <label>Device, OS or backend<input type="search" value={search} maxLength={100}
          placeholder="RTX 4090, Ryzen, Linux…" onChange={e => { setSearch(e.target.value); setOffset(0); }} /></label>
        <label>Blender version<select value={version} onChange={e => { setVersion(e.target.value); setOffset(0); }}>
          <option value="">All versions</option>
          {versions.map(v => <option key={v}>{v}</option>)}
        </select></label>
        <span role="status">{rows.length} of {blender.length} submissions</span>
      </div>
      {!rows.length ? <p>No matching submissions in this snapshot.</p> :
        <div className="bench-table" key={offset} tabIndex={0} role="region" aria-label="Individual Blender submissions">
          <table>
            <thead><tr><th>Device</th><th>Blender</th><th>Platform</th><th>Score</th><th>Submitted · UTC</th></tr></thead>
            <tbody>{visible.map(r => (
              <tr key={r.link}>
                <td><a href={r.link} target="_blank" rel="noopener noreferrer">{r.device}</a></td>
                <td>{r.version}</td><td>{r.backend} · {r.os}</td><td>{number(r.score)}</td>
                <td><time dateTime={r.utc}>{r.utc.replace('T', ' ').replace('Z', '')}</time></td>
              </tr>
            ))}</tbody>
          </table>
        </div>}
      {rows.length > pageSize && <div className="bench-controls">
        <button type="button" disabled={offset === 0}
          onClick={() => setOffset(offset - pageSize)}>Previous</button>
        <span aria-live="polite">{offset + 1}–{offset + visible.length} of {rows.length}</span>
        <button type="button" disabled={offset + visible.length >= rows.length}
          onClick={() => setOffset(offset + pageSize)}>Next</button>
      </div>}
    </section>
  );
}

function Entry({ row, currency }: { row: BenchmarkRow; currency: string }) {
  const s = row.sample;
  const charge = row.quote;
  return (
    <details className="bench-entry">
      <summary>
        <strong>{row.title}</strong> · {number(s.score)} {s.unit} · {row.price} {currency}
        <strong className="bench-value">{number(row.perCost)} {efficiencyLabel(s.direction, s.unit, currency)}</strong>
      </summary>
      <div>
        <p><a href={s.source} target="_blank" rel="noopener noreferrer">Test {s.sampleId}</a> · {s.attribution} · {s.license}
          <br />{observedAt(s.testedMs)} · {s.samples} measured samples · Confidence {row.confidence}</p>
        <p>{s.configuration}<br />{s.methodology}</p>
        <p>Product #{s.productId} · {s.productKey} · Decision #{row.decisionId}</p>
        <p><a href={row.url} target="_blank" rel="noopener noreferrer">{row.provider} offer #{row.offerId}</a> · Observation #{row.observationId}
          <br />{observedAt(row.observedMs)} · {row.native.amount} {row.native.currency}</p>
        {charge && <p>Quote {charge.source} in {row.native.currency} · Shipping {charge.shipping.min} · Fees {charge.fees}
          {' · '}Tax {charge.tax} · Duty {charge.duty}</p>}
        {row.fx && <p>Exchange rate {row.fx.rate} {currency} per {row.native.currency} · {observedAt(row.fx.asOf)} · {row.fx.source}</p>}
      </div>
    </details>
  );
}

function Comparison({ url }: { url: string }) {
  const [result, setResult] = useState<BenchmarkReport | null>();
  useEffect(() => {
    const request = new AbortController();
    void readInventory<BenchmarkReport>(url, request.signal)
      .then(data => { if (!request.signal.aborted) setResult(data); })
      .catch(() => { if (!request.signal.aborted) setResult(null); });
    return () => request.abort();
  }, [url]);
  if (result === undefined) return <p role="status">Comparing dated prices…</p>;
  if (!result) return <p role="alert">Could not compare these prices. Check the currency and destination.</p>;
  if (result.overflow) return <p role="alert">More than {result.cap} test and offer pairs. No partial ranking shown.</p>;
  const q = result.query;
  return <>
    <p>{q.basis === 'item' ? 'Item only, before shipping, fees, duties and taxes' : 'Complete delivered quotes for ' + q.destination}
      {' · '}{q.currency} · Last {q.days} days through {observedAt(result.asOfMs)}</p>
    {result.groups.length === 0 && <p>No compatible prices for this selection.</p>}
    {Object.keys(result.excluded).length > 0 && <details><summary>Excluded comparisons</summary>
      <ul>{Object.entries(result.excluded).map(([reason, n]) => <li key={reason}>{reason} · {n}</li>)}</ul>
    </details>}
    {result.groups.map(group => {
      const first = group.items[0]!;
      const s = first.sample;
      return <article key={group.key}>
        <h3>{s.workload} {s.version} · {s.profile}</h3>
        <p>{s.evidence === 'measured' ? 'Measured' : 'Estimates only'} · {s.kind === 'pc' ? 'Whole PC' : 'Component'}
          {' · '}{first.category} · {first.region} · {first.condition} · {s.direction === 'higher' ? 'Higher score is better' : 'Lower score is better, ranked by reciprocal'}</p>
        {group.items.map(row => <Entry row={row} currency={q.currency}
          key={JSON.stringify([row.observationId, row.sample.source, row.sample.sampleId])} />)}
      </article>;
    })}
  </>;
}

function Rankings() {
  const [workloads, setWorkloads] = useState<{ workload: string; samples: number }[] | null>();
  const [request, setRequest] = useState({ url: '', revision: 0 });
  const [basis, setBasis] = useState('item');
  useEffect(() => {
    const abort = new AbortController();
    void readInventory<{ workloads: NonNullable<typeof workloads> }>('/api/benchmarks', abort.signal)
      .then(result => { if (!abort.signal.aborted) setWorkloads(result.workloads); })
      .catch(() => { if (!abort.signal.aborted) setWorkloads(null); });
    return () => abort.abort();
  }, []);
  if (workloads === undefined) return <p role="status">Reading local tests…</p>;
  if (workloads === null) return <p role="alert">Local tests could not be loaded. Reopen this tab to retry.</p>;
  if (!workloads.length) return <p>To compare performance per cost, import licensed results for confirmed catalog products.
    {' '}See the <a href="https://github.com/MHughesDev/pc-scout/blob/Main/docs/BENCHMARKS.md" target="_blank" rel="noopener noreferrer">benchmark import guide</a>.</p>;
  return <>
    <p>The latest fixed prices are historical observations. Expand a row to inspect its source, confidence and currency conversion.</p>
    <form className="bench-controls" onSubmit={e => {
      e.preventDefault();
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(e.currentTarget)) params.set(key, String(value));
      if (basis === 'item') params.set('destination', 'US');
      setRequest(prev => ({ url: '/api/benchmarks/compare?' + params, revision: prev.revision + 1 }));
    }}>
      <label>Workload<select name="workload">{workloads.map(w =>
        <option key={w.workload} value={w.workload}>{w.workload} ({w.samples})</option>)}</select></label>
      <label>Price basis<select name="basis" value={basis} onChange={e => setBasis(e.target.value)}>
        <option value="item">Item only</option><option value="delivered">Delivered</option>
      </select></label>
      {basis === 'delivered' && <label>Destination<input required name="destination" defaultValue="US"
        pattern="[A-Z]{2}(-[A-Z0-9]{1,12})?" maxLength={15} /></label>}
      <label>Currency<input name="currency" defaultValue="USD" pattern="[A-Z]{3}" required maxLength={3} /></label>
      <label>Price window<select name="days" defaultValue="30">
        {[1, 7, 30, 90, 365].map(n => <option value={n} key={n}>{n} {n === 1 ? 'day' : 'days'}</option>)}
      </select></label>
      <button type="submit">Compare</button>
    </form>
    {request.url && <Comparison key={request.revision} url={request.url} />}
  </>;
}

export function Benchmarks() {
  return <main className="benchmarks">
    <h1>Benchmarks</h1>
    <section><h2>Performance per cost</h2><Rankings /></section>
    <Reference />
    <BlenderArchive />
    <VideoResults />
  </main>;
}
