import React, { useEffect, useState } from 'react';
import type { PciPage, PciReference } from '@pc-scout/core';
import { readInventory } from '../lib/inventory.js';

const count = (n: number) => n.toLocaleString('en-US');
const kinds = { vendor: 'Vendor', device: 'Controller', subsystem: 'Subsystem', generic_subsystem: 'Independent subsystem' };
const reasons = {
  malformed: 'Check the ID. Use four hexadecimal digits per field, separated by colons.',
  unknown: 'Unknown PCI ID or missing parent in this edition. No broader match substituted.',
  ambiguous: 'Conflicting names in this edition. No match returned.',
};

export function PciDetail({ row, source }: { row: PciReference; source: string }) {
  return <details className="epa-record">
    <summary>
      <strong>{row.name}</strong>
      <small>PCI {row.id} · {kinds[row.kind]}</small>
      {row.review && <span className="epa-flag">Review the published name</span>}
    </summary>
    <div><dl>
      {row.vendor && <div><dt>Vendor</dt><dd>{row.vendor.id} · {row.vendor.name}</dd></div>}
      {row.controller && <div><dt>Controller</dt><dd>{row.controller.id} · {row.controller.name}</dd></div>}
      {row.subsystemVendor && <div><dt>Subsystem vendor</dt><dd>{row.subsystemVendor.id} · {row.subsystemVendor.name}</dd></div>}
      <div><dt>Source</dt><dd><a href={source + '#L' + row.line} target="_blank" rel="noreferrer">
        pci.ids · line {row.line}</a></dd></div>
    </dl></div>
  </details>;
}

export function PciReferences() {
  const [exact, setExact] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ url: string; data?: PciPage }>();
  const [attempt, setAttempt] = useState(0);
  const params = exact ? new URLSearchParams({ id: query.trim() })
    : new URLSearchParams({ q: query.trim(), offset: String(offset) });
  if (!exact && kind) params.set('kind', kind);
  const url = '/api/specifications/pci?' + params;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<PciPage>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, attempt]);
  const page = result?.url === url ? result.data : undefined;
  const coverage = result?.data?.coverage;
  return <>
    <div className="market-heading">
      <div><small>PCI ID PROJECT · OFFLINE REFERENCE</small><h1>PCI identifiers</h1></div>
      {coverage && <div className="market-totals">
        <span><b>{count(coverage.kinds.vendor)}</b>Vendors</span>
        <span><b>{count(coverage.kinds.device)}</b>Controllers</span>
        <span><b>{count(coverage.kinds.subsystem + coverage.kinds.generic_subsystem)}</b>Subsystems</span>
      </div>}
    </div>
    <p>Look up a PCI name or an exact ID. Controllers can appear in many products.
      A name cannot confirm a retail SKU, compatibility, availability or performance.</p>
    <div className="market-controls">
      <label>Find by<select value={exact ? 'id' : 'name'} onChange={e => {
        setExact(e.target.value === 'id'); setQuery(''); setOffset(0);
      }}><option value="name">Name</option><option value="id">Exact PCI ID</option></select></label>
      <label>{exact ? 'PCI identifier' : 'Vendor or device name'}<input type="search" maxLength={exact ? 48 : 96}
        value={query} placeholder={exact ? '10de:2684' : 'GeForce RTX 4090'}
        onChange={e => { setQuery(e.target.value); setOffset(0); }} /></label>
      {!exact && <label>Record type<select value={kind} onChange={e => { setKind(e.target.value); setOffset(0); }}>
        <option value="">All types</option>
        {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
    </div>
    {exact && <p>Enter vendor alone, vendor:device or vendor:device:subvendor:subdevice, in pci.ids order.</p>}
    {result?.url !== url ? <p role="status">Reading local PCI identifiers…</p> : !page ?
      <p role="alert">Reference unavailable. <button onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>Retry</button></p> :
      <>
        <p role="status">{page.status === 'search' || page.status === 'matched'
          ? count(page.total) + ' matching PCI ' + (page.total === 1 ? 'name' : 'names') : reasons[page.status]}</p>
        {page.items.map(row => <PciDetail key={row.id} row={row} source={page.release.source} />)}
        {page.total > 20 && <div className="market-pager">
          <button disabled={!offset} onClick={() => setOffset(offset - 20)}>Previous</button>
          <span>{count(offset + 1)}–{count(offset + page.items.length)} of {count(page.total)}</span>
          <button disabled={offset + 20 >= page.total} onClick={() => setOffset(offset + 20)}>Next</button>
        </div>}
        <p>Full edition · {count(page.coverage.keys)} keys · {count(page.coverage.matched)} resolved ·{' '}
          {count(page.coverage.unknown)} unknown · {count(page.coverage.ambiguous)} ambiguous · {count(page.coverage.malformed)} malformed.</p>
        <p className="market-credit"><a href={page.release.project} target="_blank" rel="noreferrer">{page.release.credit}</a>
          {' · '}{page.release.license} · Version {page.release.version} · Retrieved {page.release.retrievedAt.slice(0, 10)}.</p>
      </>}
  </>;
}
