import React, { useState } from 'react';
import { dateLabel, price } from '../lib/market.js';
import { useReport } from './useMarketReport.js';

interface Point {
  category: string; group: string; label: string; title: string; date: string;
  cents: number; method: string; overlap: boolean;
}
interface Report {
  date: string; dates: string[]; observations: number; groups: number; raw: number;
  total: number; offset: number; items: Point[];
  coverage: {
    category: string; page: string; version: string; sha256: string; raw: number; observations: number;
    discovery: number; conflicts: number; missingMethod: number; duplicates: number;
  }[];
  overlap: { possible: number; dates: string[]; incomplete: boolean };
}

const names: Record<string, string> = { gpu:'Graphics cards', cpu:'Processors', ssd:'SSDs', hdd:'Hard drives',
  ram:'Memory kits', minipc:'Mini PCs', oled:'OLED monitors' };
const initial = { q:'', category:'', group:'', date:'', order:'date' };

export function DatedAsk({ row, show }: { row: Point; show?: () => void }) {
  return <article className="catalog-product">
    <div>
      <small>{names[row.category]} · {row.method}</small>
      <h2>{row.label}</h2>
      <p>{row.title}</p>
      {row.overlap && <small>May overlap with the same day's Newegg catalog</small>}
    </div>
    <div className="market-low">
      <b>{price(row.cents)}</b><time dateTime={row.date}>{dateLabel(row.date)}</time>
      {show && <p><button type="button" onClick={show}>View group history</button></p>}
    </div>
  </article>;
}

export function PriceHistories() {
  const [filters, setFilters] = useState(initial);
  const [offset, setOffset] = useState(0);
  const change = (update: Partial<typeof initial>) => {
    setOffset(0);
    setFilters(f => ({...f, ...update}));
  };
  const query = new URLSearchParams({ offset:String(offset) });
  for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key,value.trim());
  const { data, prior, status } = useReport<Report>('/api/market/histories?' + query);
  const archive = data ?? prior;
  return <section aria-labelledby="histories-heading" className="hdd-index">
    <header className="market-heading">
      <div>
        <small>UNITED STATES · USD · NEWEGG CATALOG</small>
        <h1 id="histories-heading">Daily prices by model group</h1>
        <p>TechFuel HQ tracks one asking price per group on each reported day.
          {archive && ' Latest sample ' + dateLabel(archive.date) + ' UTC.'}</p>
      </div>
      {archive && <div className="market-totals">
        <span><b>{archive.groups}</b>Model groups</span>
        <span><b>{archive.observations.toLocaleString()}</b>Dated asks</span>
      </div>}
    </header>
    <p>The retailer item can change within a group. Check each title and collection method before comparing dates.
      Seller, condition, shipping and current availability are unknown.</p>
    {archive && <details className="market-updates">
      <summary>Sources, exclusions and catalog overlap</summary>
      <p>Adapted from Lowell K. Wood IV, TechFuel HQ under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
        {' '}{archive.observations.toLocaleString()} of {archive.raw.toLocaleString()} records retained.
        Each source link gives its method and files.</p>
      <p>{archive.overlap.possible} potential matches across {archive.overlap.dates.length} dates shared with the Newegg catalog.
        The same amount and similar titles can describe different variants.
        {archive.overlap.incomplete && ' Some catalog dates were unavailable.'}</p>
      <div className="hdd-table" role="region" aria-label="Price history sources" tabIndex={0}>
        <table><thead><tr><th>Dataset</th><th>Retained</th><th>Discovery only</th>
          <th>Conflicts</th><th>Missing method</th><th>Repeats</th><th>CSV SHA-256</th></tr></thead>
          <tbody>{archive.coverage.map(s => <tr key={s.category}>
            <td><a href={s.page}>{names[s.category]}</a><small>v{s.version}</small></td>
            <td>{s.observations} / {s.raw}</td><td>{s.discovery}</td><td>{s.conflicts}</td>
            <td>{s.missingMethod}</td><td>{s.duplicates}</td><td><small>{s.sha256}</small></td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
    <section className="market-controls" aria-label="Model price filters">
      <label>Model, title or method<input type="search" maxLength={120} placeholder="DDR5 2x16GB, Ryzen…"
        value={filters.q} onChange={e => change({ q:e.target.value })} /></label>
      <label>Category<select value={filters.category} onChange={e => change({category:e.target.value, group:''})}>
        <option value="">All categories</option>
        {Object.entries(names).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Capture day (UTC)<select value={filters.date} onChange={e => change({date:e.target.value})}>
        <option value="">All dates</option><option value="latest">Latest day</option>
        {archive?.dates.map(date => <option key={date} value={date}>{dateLabel(date)}</option>)}
      </select></label>
      <label>Sort by<select value={filters.order} onChange={e => change({order:e.target.value})}>
        <option value="date">Latest first</option><option value="price">Lowest price</option>
      </select></label>
      <button type="button" onClick={() => change(initial)}>Reset</button>
    </section>
    {filters.group && <p>Showing {filters.group} <button type="button" onClick={() => change({group:''})}>Clear group</button></p>}
    {status}
    {data && <>
      <div className="market-caption"><span role="status">{data.total.toLocaleString()} matching prices</span></div>
      {data.items.map(row => <DatedAsk key={row.category + row.group + row.date} row={row}
        show={filters.group ? undefined : () => change({...initial, category:row.category, group:row.group})} />)}
      {!data.items.length ? <div className="market-empty"><button onClick={() => change(initial)}>Show all prices</button></div> :
        <div className="market-pager">
          <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
          <span>{offset + 1}–{offset + data.items.length} of {data.total}</span>
          <button disabled={offset + data.items.length >= data.total} onClick={() => setOffset(offset + 25)}>Next</button>
        </div>}
    </>}
  </section>;
}
