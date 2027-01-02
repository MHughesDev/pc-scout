import { SignalPath } from './SignalPath.js';
import React, { useEffect, useState } from 'react';
import type { DisplayModel, DisplayPage } from '@pc-scout/core';
import { readInventory } from '../lib/inventory.js';

const count = (n: number) => n.toLocaleString('en-US');

export function DisplayRecord({ model }: { model: DisplayModel }) {
  return <details className="epa-record">
    <summary>
      <strong>{model.code} · {[...new Set(model.variants.map(v => v.maker))].join(' / ')}</strong>
      <small>{count(model.samples)} reports · {model.variants.length} measurement groups</small>
      {model.disputed && <span className="epa-flag">Conflicting resolution or diagonal</span>}
      {model.makerConflict && <span className="epa-flag">Different maker labels</span>}
    </summary>
    <div tabIndex={0} role="region" aria-label={'Measurements for ' + model.code}>
      <table><thead><tr><th>Maker</th><th>Input</th><th>Resolution</th><th>Inches</th>
        <th>Reports</th><th>Years reported</th><th>With year</th></tr></thead>
        <tbody>{model.variants.map((v, i) => <tr key={i}>
          <td>{v.maker}</td><td>{v.input}</td><td>{v.resolution ?? '—'}</td><td>{v.inches?.toFixed(1) ?? '—'}</td>
          <td>{count(v.samples)}</td><td>{v.earliest === null ? '—' :
            v.earliest === v.latest ? v.earliest : v.earliest + '–' + v.latest}</td>
          <td>{count(v.dated)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

const defaults = { q: '', input: '', review: '', offset: 0 };
export function DisplayModels() {
  const [filters, set] = useState(defaults);
  const [result, setResult] = useState<{ url: string; data?: DisplayPage }>();
  const [retry, setRetry] = useState(0);
  const { q, input, review, offset } = filters;
  const params = new URLSearchParams({ q: q.trim(), offset: String(offset) });
  if (input) params.set('input', input);
  if (review) params.set('review', review);
  const url = '/api/display-models?' + params;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<DisplayPage>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, retry]);
  const page = result?.url === url ? result.data : undefined;
  const c = result?.data?.coverage;
  const change = (patch: Partial<typeof filters>) => set(prev => ({ ...prev, offset: 0, ...patch }));
  return <section aria-label="Display models">
    <SignalPath />
    <div className="market-heading">
      <div><small>LINUX HARDWARE · EDID</small><h1>Display model evidence</h1></div>
      {c && <div className="market-totals">
        <span><b>{count(c.codes)}</b>Display codes</span>
        <span><b>{count(c.groups)}</b>Measurement groups</span>
        <span><b>{count(c.disputed)}</b>Disputed codes</span>
      </div>}
    </div>
    <p>Displays report their own specifications through EDID. Several panels can share one code.
      Filters find codes and retain all reported variants. A dash marks a missing or withheld value.</p>
    <div className="market-controls">
      <label>Code, maker or resolution<input type="search" placeholder="DELA0E9, Acer, 1920x1080" value={q}
        maxLength={96} onChange={e => change({ q: e.target.value })} /></label>
      <label>Input<select value={input} onChange={e => change({ input: e.target.value })}>
        <option value="">Either input</option><option value="digital">Digital</option><option value="analog">Analog</option>
      </select></label>
      <label>Review<select value={review} onChange={e => change({ review: e.target.value })}>
        <option value="">All codes</option><option value="disputed">Conflicting measurements</option>
        <option value="maker">Different maker labels</option><option value="missing">Incomplete fields</option>
      </select></label>
      <button onClick={() => set(defaults)}>Reset</button>
    </div>
    {result?.url !== url ? <p role="status">Reading display reports…</p> : !page || !c ?
      <p role="alert">Display reports unavailable. <button onClick={() => { setResult(undefined); setRetry(n => n + 1); }}>Retry</button></p> :
      <>
        <details className="epa-fields"><summary>Source coverage · {count(c.evidence)} accepted reports</summary>
          <p>Of {count(c.raw)} source reports, {count(c.losses.invalidCode)} had unusable model codes.
            The table covers the {count(c.evidence)} accepted reports. Repeated measurements contribute support within each group.</p>
          <div><table><thead><tr><th>Field</th><th>Present</th><th>Blank</th><th>Withheld</th></tr></thead>
            <tbody>{([['Resolution', c.resolution, c.losses.invalidResolution], ['Diagonal', c.diagonal, c.losses.invalidInches],
              ['Year made', c.dated, c.losses.invalidYear]] as const).map(([label, n, withheld]) =>
              <tr key={label}><td>{label}</td><td>{count(n)} ({(100 * n / c.evidence).toFixed(1)}%)</td>
                <td>{count(c.evidence - n - withheld)}</td><td>{count(withheld)}</td></tr>)}</tbody>
          </table></div>
          <p>{count(c.truncatedMakers)} reports have shortened maker labels.
            {' '}{count(c.differentResolutions)} codes have multiple resolutions and {count(c.differentInches)} have multiple diagonals.
            These counts overlap. No panel identity or compatibility is inferred.</p>
        </details>
        <p role="status">{count(page.total)} matching display codes</p>
        {page.items.map(model => <DisplayRecord key={model.code} model={model} />)}
        {page.total > 15 && <div className="market-pager">
          <button disabled={!offset} onClick={() => change({ offset: offset - 15 })}>Previous</button>
          <span>{count(offset + 1)}–{count(offset + page.items.length)} of {count(page.total)}</span>
          <button disabled={offset + 15 >= page.total} onClick={() => change({ offset: offset + 15 })}>Next</button>
        </div>}
        <p className="market-credit">Adapted from <a href={page.project}>{page.credit}</a> · <a href={page.license}>CC BY 4.0</a>.
          Publication {page.committed.slice(0, 10)}. {page.sources.map(source => <span key={source.input}>
            <a href={source.url}>{source.input}</a> · {count(source.rows)} reports retrieved {source.retrievedAt.slice(0, 10)}. </span>)}</p>
      </>}
  </section>;
}
