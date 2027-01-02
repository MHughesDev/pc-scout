import React, { useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';

type Totals = { raw: number; conflictRows: number; duplicates: number; excluded: number; evidence: number; groups: number };
type Page = {
  coverage: Totals & {
    source: string; publisher: string; revision: string; terms: string; license: string;
    conflictKeys: number; multiSizeLabels: number; makers: string[]; sizes: string[];
    classes: (Totals & { kind: string })[];
  };
  items: { kind: string; maker: string; model: string; size: string; sizeCount: number; reports: number }[];
  total: number; offset: number;
};
const count = (n: number) => n.toLocaleString('en-US');

export function StorageCoverage({ coverage: c }: Pick<Page, 'coverage'>) {
  return <>
    <p className="spec-credits">Grouped from <a href={c.source + '/tree/' + c.revision} target="_blank" rel="noreferrer">
      {c.publisher} SMART</a> · <a href={c.terms} target="_blank" rel="noreferrer">{c.license}</a> · {count(c.groups)} groups
      from {count(c.evidence)} source reports across all classes.</p>
    <p>Source reports can overlap. Labels may be abbreviated. {count(c.multiSizeLabels)} model labels appear at several
      capacities. Check the exact drive before comparing. These groups cannot establish unique products, availability,
      compatibility or failure rates.</p>
    <details className="epa-fields">
      <summary>How {count(c.raw)} source rows were reconciled</summary>
      <p>We withheld every row for {count(c.conflictKeys)} conflicting report keys and collapsed the remaining repeats.
        Other exclusions include ambiguous labels, conflicting capacities and groups with only one report.
        Capacities use decimal GB and TB. Binary GiB and TiB differ. Check whether a drive is included,
        its sector format and power, the internal protocol and the external bridge independently.
        Classes follow the publisher. SSD alone does not establish a drive interface.</p>
      <div role="region" aria-label="Storage source coverage" tabIndex={0}>
        <table><thead><tr><th>Class</th><th>Raw rows</th><th>Conflict rows</th><th>Repeats</th>
          <th>Other exclusions</th><th>Source reports</th><th>Groups</th></tr></thead>
          <tbody>{[...c.classes, { ...c, kind: 'All' }].map(r => <tr key={r.kind}>
            <td>{r.kind}</td><td>{count(r.raw)}</td><td>{count(r.conflictRows)}</td><td>{count(r.duplicates)}</td>
            <td>{count(r.excluded)}</td><td>{count(r.evidence)}</td><td>{count(r.groups)}</td>
          </tr>)}</tbody></table>
      </div>
    </details>
  </>;
}

export function StorageRows({ items }: Pick<Page, 'items'>) {
  return <div role="region" aria-label="Reported storage model groups" tabIndex={0}>
    <table className="spec-table"><thead><tr><th>Maker</th><th>Model label</th><th>Class</th>
      <th>Reported capacity</th><th>Capacities for label</th><th>Source reports</th></tr></thead>
      <tbody>{items.map(r => <tr key={[r.kind, r.maker, r.model, r.size].join('|')}>
        <td>{r.maker}</td><td>{r.model}</td><td>{r.kind}</td><td>{r.size}</td>
        <td>{r.sizeCount}</td><td>{count(r.reports)}</td>
      </tr>)}</tbody></table>
  </div>;
}

function StorageLookup() {
  const [filters, setFilters] = useState({ q: '', maker: '', kind: '', size: '', offset: 0 });
  const [result, setResult] = useState<{ url: string; page?: Page }>();
  const [retry, setRetry] = useState(0);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  const url = '/api/storage-models?' + params;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<Page>(url, controller.signal).then(page => {
        if (!controller.signal.aborted) setResult({ url, page });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, retry]);
  const set = (patch: Partial<typeof filters>) => setFilters(prev => ({ ...prev, offset: 0, ...patch }));
  const page = result?.url === url ? result.page : undefined;
  const coverage = result?.page?.coverage;
  const { offset } = filters;
  return <>
    {coverage && <StorageCoverage coverage={coverage} />}
    <div className="market-controls epa-controls">
      <label>Storage model<input type="search" maxLength={100} placeholder="970 EVO, ST500DM…" value={filters.q}
        onChange={e => set({ q: e.target.value })} /></label>
      <label>Reported maker<select value={filters.maker} onChange={e => set({ maker: e.target.value })}>
        <option value="">All makers</option>{coverage?.makers.map(m => <option key={m}>{m}</option>)}
      </select></label>
      <label>Class<select value={filters.kind} onChange={e => set({ kind: e.target.value })}>
        <option value="">All classes</option>{coverage?.classes.map(c => <option key={c.kind}>{c.kind}</option>)}
      </select></label>
      <label>Capacity<select value={filters.size} onChange={e => set({ size: e.target.value })}>
        <option value="">All capacities</option>{coverage?.sizes.map(s => <option key={s}>{s}</option>)}
      </select></label>
    </div>
    {result?.url !== url ? <p role="status">Reading storage models…</p> : !page ?
      <p role="alert">Cannot load storage models. <button onClick={() => {
        setResult(undefined); setRetry(n => n + 1);
      }}>Retry</button></p> : <>
        <p role="status">{count(page.total)} matching groups{!page.total && ' · Try a shorter model or another capacity.'}</p>
        {page.total > 0 && <StorageRows items={page.items} />}
        {page.total > 25 && <div className="market-pager">
          <button disabled={!offset} onClick={() => set({ offset: offset - 25 })}>Previous groups</button>
          <span>{count(offset + 1)}–{count(offset + page.items.length)} of {count(page.total)}</span>
          <button disabled={offset + page.items.length >= page.total} onClick={() => set({ offset: offset + 25 })}>Next groups</button>
        </div>}
      </>}
  </>;
}

export function StorageModels() {
  const [open, setOpen] = useState(false);
  return <details className="epa-fields" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Storage model lookup · HDD, NVMe and SSD · Linux Hardware</summary>
    {open && <StorageLookup />}
  </details>;
}
