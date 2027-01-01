import { DisplayModels } from './DisplayModels.js';
import React, { useEffect, useState } from 'react';
import { canonicalGtin, type EnergyPage } from '@pc-scout/core';
import { IdentifierReferences } from './PciReferences.js';
import { ComponentSpecifications } from './ComponentSpecifications.js';
import { readInventory } from '../lib/inventory.js';

const count = (n: number) => n.toLocaleString('en-US');
type Publication = EnergyPage['publications'][number];
type Item = EnergyPage['items'][number];

export function EnergyRecord({ item, source, fields }: { item: Item; source: Publication; fields: EnergyPage['fields'] }) {
  const { row, valid, shared, rejected } = item;
  return <details className="epa-record">
    <summary>
      <strong>{row.brand_name} · {row.model_number}</strong>
      <small>{source.name} · ID {row.pd_id} · {row.markets}</small>
      {(shared > 0 || valid > 1 || rejected > 0) && <span className="epa-flag">Review product codes</span>}
    </summary>
    <div>
      <p>Model or family reported by <a href={'https://data.energystar.gov/api/views/' + source.id}
        target="_blank" rel="noreferrer">{source.publisher}</a>.
        Source updated {source.updated} · Collected {source.collected}.</p>
      <p>{valid} distinct valid GTINs · {shared} shared with other records · {rejected} excluded tokens.
        A valid checksum alone cannot identify a SKU.</p>
      <dl>{fields.filter(f => f.dataset === source.id && row[f.key] !== undefined).map(f =>
        <div key={f.key}><dt title={f.key}>{f.label}{f.key === 'upc' && ' (as published)'}</dt><dd>{row[f.key]}</dd></div>)}</dl>
    </div>
  </details>;
}

export function Population({ source, fields }: { source: Publication; fields: EnergyPage['fields'] }) {
  return <details className="epa-fields">
    <summary>Field coverage · {source.name} · {count(source.cells)} populated cells</summary>
    <p>Across all {count(source.records)} records in this publication, before search filters.
      Blank fields can be inapplicable. Identifiers and metadata are included.</p>
    <div tabIndex={0} role="region" aria-label="Field population">
      <table><thead><tr><th>Published field</th><th>Present</th><th>Missing</th><th>Populated</th></tr></thead>
        <tbody>{fields.filter(f => f.dataset === source.id).map(f => <tr key={f.key}>
          <td title={f.key}>{f.label}</td><td>{count(f.populated)}</td><td>{count(source.records - f.populated)}</td>
          <td>{(100 * f.populated / source.records).toFixed(1)}%</td>
        </tr>)}</tbody></table>
    </div>
  </details>;
}

function EnergySpecifications() {
  const [display, setDisplay] = useState(false);
  return <>
    <nav className="spec-library" aria-label="Certification and display reports">
      <button aria-pressed={!display} onClick={() => setDisplay(false)}>EPA certifications</button>
      <button aria-pressed={display} onClick={() => setDisplay(true)}>Display models · EDID</button>
    </nav>
    {display ? <DisplayModels /> : <EnergyLibrary />}
  </>;
}

function EnergyLibrary() {
  const [query, setQuery] = useState({ dataset: '', q: '', gtin: '', us: false, offset: 0 });
  const [result, setResult] = useState<{ url: string; data?: EnergyPage }>();
  const [attempt, setAttempt] = useState(0);
  const { dataset, q, gtin, us, offset } = query;
  const params = new URLSearchParams({ q: q.trim(), us: String(us), offset: String(offset) });
  if (dataset) params.set('dataset', dataset);
  if (gtin.trim()) params.set('gtin', gtin.trim());
  const invalid = !!gtin.trim() && !canonicalGtin(gtin.trim());
  const url = '/api/specifications?' + params;
  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<EnergyPage>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, invalid, attempt]);
  const page = result?.url === url ? result.data : undefined;
  const publications = result?.data?.publications ?? [];
  const source = publications.find(s => s.id === dataset);
  const change = (patch: Partial<typeof query>) => setQuery(prev => ({ ...prev, offset: 0, ...patch }));
  return <>
    <div className="market-heading">
      <div><small>US EPA · ENERGY STAR OPEN DATA</small><h1>Hardware specifications</h1></div>
      {!!publications.length && <div className="market-totals">
        <span><b>{count(publications.reduce((n, p) => n + p.records, 0))}</b>Certifications</span>
        <span><b>{count(publications.reduce((n, p) => n + p.us, 0))}</b>US reported</span>
        <span><b>{publications.length}</b>Datasets</span>
      </div>}
    </div>
    <p>Explore dated models, families and tested configurations. These records cannot establish current stock, price or compatibility.</p>
    <div className="market-controls epa-controls">
      <label>Brand, model, processor or ID<input type="search" value={q} maxLength={120}
        placeholder="Dell IPS, Ryzen…" onChange={e => change({ q: e.target.value })} /></label>
      <label>Dataset<select value={dataset} onChange={e => change({ dataset: e.target.value })}>
        <option value="">All publications</option>
        {publications.map(p => <option key={p.id} value={p.id}>{p.name} ({count(p.records)})</option>)}
      </select></label>
      <label>Exact GTIN, UPC or EAN<input type="search" value={gtin} maxLength={30}
        aria-invalid={invalid} onChange={e => change({ gtin: e.target.value })} /></label>
      <label>Markets<select value={us ? 'us' : 'all'} onChange={e => change({ us: e.target.value === 'us' })}>
        <option value="all">All markets</option><option value="us">Includes US</option>
      </select></label>
    </div>
    {invalid ? <p role="alert">Check the code length and check digit.</p> : result?.url !== url ?
      <p role="status">Reading local specifications…</p> : !page ?
      <p role="alert">Cannot load the release. <button onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>Retry</button></p> :
      <>
        {source ? <Population source={source} fields={page.fields} /> : <p>Select a dataset to inspect its field coverage.</p>}
        <p role="status">{count(page.total)} matching records · {count(page.codes.distinct)} distinct valid GTINs across all datasets,
          {' '}{count(page.codes.shared)} shared by multiple records.</p>
        {page.items.map(item => <EnergyRecord key={item.dataset + item.row.pd_id} item={item}
          fields={page.fields} source={publications.find(p => p.id === item.dataset)!} />)}
        {page.total > 15 && <div className="market-pager">
          <button disabled={!offset} onClick={() => change({ offset: offset - 15 })}>Previous</button>
          <span>{count(offset + 1)}–{count(offset + page.items.length)} of {count(page.total)}</span>
          <button disabled={offset + page.items.length >= page.total} onClick={() => change({ offset: offset + 15 })}>Next</button>
        </div>}
        <p className="market-credit">Source · <a href="https://data.energystar.gov/" target="_blank" rel="noreferrer">
          EPA ENERGY STAR</a> · <a href="https://edg.epa.gov/EPA_Data_License.html" target="_blank" rel="noreferrer">
          EPA Standard Open Data License</a>. The reference files are separate from live listings and canonical products.</p>
      </>}
  </>;
}

export function Specifications() {
  const [library, setLibrary] = useState('energy');
  return <main className="market epa">
    <nav className="spec-library" aria-label="Specification libraries">
      <button aria-pressed={library === 'energy'} onClick={() => setLibrary('energy')}>ENERGY STAR</button>
      <button aria-pressed={library === 'components'} onClick={() => setLibrary('components')}>Components & standards</button>
      <button aria-pressed={library === 'pci'} onClick={() => setLibrary('pci')}>PCI identifiers</button>
      <button aria-pressed={library === 'usb'} onClick={() => setLibrary('usb')}>USB identifiers</button>
    </nav>
    {library === 'pci' || library === 'usb'
      ? <IdentifierReferences key={library} namespace={library === 'pci' ? 'PCI' : 'USB'} /> : library === 'components' ? <ComponentSpecifications /> : <EnergySpecifications />}
  </main>;
}
