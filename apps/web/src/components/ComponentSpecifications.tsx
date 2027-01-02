import React, { useEffect, useState } from 'react';
import type { ComponentPage, ComponentReference, ReferenceSource } from '@pc-scout/core';
import { readInventory } from '../lib/inventory.js';
import { StorageModels } from './StorageModels.js';

const count = (n: number) => n.toLocaleString('en-US');
const names = { techapi: 'TechAPI', techfuel: 'TechFuel HQ' };
const groups: Record<string, string> = { cpu: 'Processors', gpu: 'Graphics', motherboard: 'Motherboards',
  chipset: 'Chipsets', socket: 'Sockets', standard: 'Standards', soc: 'Systems on chip', laptop: 'Laptops',
  monitor: 'Monitors', ram: 'Memory', storage: 'Storage', psu: 'Power supplies', case: 'Cases' };
const value = (v: unknown) => Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
const label = (key: string) => key.replaceAll('_', ' ');

export function ReferenceDetail({ row }: { row: ComponentReference }) {
  const fields = Object.entries(row.fields);
  const level = row.group === 'chipset' ? 'Chipset' : row.group === 'soc' ? 'Controller'
    : row.group === 'motherboard' ? 'Board' : row.group === 'gpu' ? 'Family' : 'Model';
  return <details className="epa-record">
    <summary><strong>{row.name}</strong>
      <small>{names[row.source]} · {groups[row.group]} · {row.id} · {fields.length} fields</small>
      {row.publisherVerified === false && <span className="epa-flag">Unverified by publisher</span>}
      {!row.citations.length && <span className="epa-flag">No individual source URL</span>}
    </summary>
    <div>
      <p>{row.maker && <>Maker or brand · {row.maker}. </>}{row.release && <>Reported release · {row.release}. </>}
        {row.publisherCheckDate ? 'Publisher check · ' + row.publisherCheckDate :
          (row.publisherVerified ? 'TechAPI marks this record verified.' : 'TechAPI does not mark this record verified.')}</p>
      <p>{level} reference · <code>{row.source}:{row.group}:{row.id}</code>.
        This publisher ID alone cannot identify a sellable part. Check its maker, part number and revision.</p>
      {row.base && <p>Base model · {row.base}{row.variant && <> · Variant from {row.variant.source_dataset}, row {row.variant.source_row}</>}</p>}
      <p>{row.citations.map((url, i) => <React.Fragment key={url}>
        <a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname} [{i + 1}]</a>{' '}
      </React.Fragment>)}</p>
      {fields.length ? <dl>{fields.map(([key, v]) =>
        <div key={key}><dt title={key}>{label(key)}</dt><dd>{value(v)}</dd></div>)}</dl> : <p>No structured specifications in this record.</p>}
    </div>
  </details>;
}

type Coverage = ComponentPage['coverage'][number];
export function ReferenceCoverage({ entry }: { entry: Coverage }) {
  const { source, group, populated, cited, cells, rows, publisherVerified, fields, hardware } = entry;
  const percentage = (n: number) => (100 * n / rows).toFixed(1) + '%';
  return <details className="epa-fields">
    <summary>{names[source]} · {groups[group]} · {count(rows)} records · {count(cells)} populated fields</summary>
    <p>{count(populated)} with fields · {count(cited)} with citations
      {publisherVerified !== null && <> · {count(publisherVerified)} marked verified by publisher</>}.
      Counts cover the entire publication group. Some fields only apply to certain records.</p>
    <div tabIndex={0} role="region" aria-label="Component field population">
      <table className="spec-table">
        <thead><tr><th>Source field</th><th>Present</th><th>Missing</th><th>Populated</th></tr></thead>
        <tbody>{fields.map(f => <tr key={f.key}><td>{f.key}</td><td>{count(f.present)}</td>
          <td>{count(rows - f.present)}</td><td>{percentage(f.present)}</td></tr>)}</tbody>
      </table>
      {!!hardware.length && <>
        <p>PC Scout fields with directly comparable source columns. Unmapped values stay unknown.</p>
        <table className="spec-table"><thead><tr><th>Hardware field</th><th>Source field</th><th>Present</th><th>Missing</th></tr></thead>
          <tbody>{hardware.map(f => <tr key={f.key}>
            <td title={f.key}>{f.label}</td><td>{f.from ?? '—'}</td><td>{count(f.present)}</td><td>{count(rows - f.present)}</td>
          </tr>)}</tbody></table>
      </>}
    </div>
  </details>;
}

function CategoryMatrix({ categories }: Pick<ComponentPage, 'categories'>) {
  return <details className="epa-fields">
    <summary>Reference coverage across {categories.length} part categories</summary>
    <p>Records by source, including identity-only rows. Counts exclude whole systems, chipsets, sockets, SoCs and standards.
      Both publications started with zero imported records. Reference evidence never fills inventory fields automatically.</p>
    <div tabIndex={0} role="region" aria-label="Component coverage matrix">
      <table><thead><tr><th>Category</th><th>Schema fields</th><th>TechAPI</th><th>TechFuel HQ</th></tr></thead>
        <tbody>{categories.map(c => <tr key={c.category}><td>{c.label}</td>
          <td>{c.fields}</td><td>{count(c.techapi)}</td><td>{count(c.techfuel)}</td></tr>)}</tbody></table>
    </div>
  </details>;
}

export function ComponentSpecifications() {
  const [query, setQuery] = useState({ q: '', group: 'cpu', source: '', evidence: 'populated', offset: 0 });
  const [result, setResult] = useState<{ url: string; data?: ComponentPage }>();
  const [attempt, setAttempt] = useState(0);
  const { q, group, source, evidence, offset } = query;
  const params = new URLSearchParams({ q: q.trim(), offset: String(offset) });
  if (group) params.set('group', group);
  if (source) params.set('source', source);
  if (evidence) params.set('evidence', evidence);
  const url = '/api/component-specifications?' + params;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<ComponentPage>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, attempt]);
  const page = result?.url === url ? result.data : undefined;
  const change = (patch: Partial<typeof query>) => setQuery(prev => ({ ...prev, offset: 0, ...patch }));
  const coverage = page?.coverage.filter(c => (!group || c.group === group) && (!source || c.source === source)) ?? [];
  return <>
    <div className="market-heading">
      <div><small>HARDWARE REFERENCE</small><h1>Components & standards</h1></div>
      {page && <div className="market-totals">
        <span><b>{count(page.coverage.reduce((n, c) => n + c.rows, 0))}</b>Source records</span>
        <span><b>{count(page.coverage.reduce((n, c) => n + c.populated, 0))}</b>With fields</span>
      </div>}
    </div>
    <p>Publisher records can overlap or disagree. Verify the exact revision, firmware and physical fit before use.
      Publisher checks do not establish compatibility.</p>
    {page && <p className="spec-credits">Adapted datasets · {Object.values(page.releases).map(s =>
      <React.Fragment key={s.commit}><a href={s.url} target="_blank" rel="noreferrer">{s.credit}</a>
        {' '}(<a href={s.terms} target="_blank" rel="noreferrer">{s.license}</a>, commit {s.committed.slice(0, 10)}){' '}
      </React.Fragment>)} · © 2026 TechFuel HQ for its dataset</p>}
    <StorageModels />
    <div className="market-controls epa-controls">
      <label>Model, ID or specification<input type="search" value={q} maxLength={100}
        placeholder="14900K, AM5…" onChange={e => change({ q: e.target.value })} /></label>
      <label>Group<select value={group} onChange={e => change({ group: e.target.value })}>
        <option value="">All groups</option>
        {Object.entries(groups).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>Publisher<select value={source} onChange={e => change({ source: e.target.value })}>
        <option value="">Both publishers</option>
        {(Object.keys(names) as ReferenceSource[]).map(key => <option key={key} value={key}>{names[key]}</option>)}
      </select></label>
      <label>Evidence<select value={evidence} onChange={e => change({ evidence: e.target.value })}>
        <option value="">All records</option><option value="populated">With fields</option>
        <option value="verified">TechAPI verified</option><option value="cited">With citation</option>
        <option value="empty">No fields</option>
      </select></label>
    </div>
    {result?.url !== url ? <p role="status">Reading local components…</p> : !page ?
      <p role="alert">Cannot load the release. <button onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>Retry</button></p> :
      <>
        <CategoryMatrix categories={page.categories} />
        {group ? coverage.map(c => <ReferenceCoverage key={c.source} entry={c} />) :
          <p>Select a group to inspect source fields and coverage gaps.</p>}
        {coverage.some(c => c.source === 'techfuel' && c.group === 'cpu') &&
          <p>TechFuel HQ uses mixed power definitions. Its Intel K-series tdp_w can be maximum turbo power.
            Compare against the manufacturer before sizing a power supply.</p>}
        <p role="status">{count(page.total)} matching records{!page.total && ' · Try another group, publisher or evidence filter.'}</p>
        {page.items.map(row => <ReferenceDetail key={[row.source, row.group, row.id].join('/')} row={row} />)}
        {page.total > 15 && <div className="market-pager">
          <button disabled={!offset} onClick={() => change({ offset: offset - 15 })}>Previous</button>
          <span>{count(offset + 1)}–{count(offset + page.items.length)} of {count(page.total)}</span>
          <button disabled={offset + page.items.length >= page.total} onClick={() => change({ offset: offset + 15 })}>Next</button>
        </div>}
      </>}
  </>;
}
