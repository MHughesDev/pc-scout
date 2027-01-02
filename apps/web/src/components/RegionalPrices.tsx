import { useState } from 'react';
import { price, dateLabel } from '../lib/market.js';
import { useReport } from './useMarketReport.js';

const labels = { ram: 'DDR5 memory', hdd: 'Internal hard drives', ssd: 'NVMe SSDs', storage: 'Combined storage', panel: '57-category panel' };
const defaults = { q: '', category: '', date: '', zip: '', order: 'recent' };
type RecordRow = {
  title: string; category: 'ram' | 'ssd' | 'hdd'; capacity: [number, string] | null; low: number; high: number;
  history: { date: string; cents: number; zips: string[] }[];
};
type Result = {
  coverage: {
    observations: number; regionalObservations: number; rejected: number; unknownCapacity: number; dates: string[];
    markets: Record<string, string>; sources: Record<keyof typeof labels, { repo: string; revision: string }>;
  };
  total: number; observations: number; regionalObservations: number; items: RecordRow[];
};

function RegionalItem({ row }: { row: RecordRow }) {
  const [open, setOpen] = useState(false);
  const through = row.history.at(-1)!.date;
  return <article>
    <button type="button" className="market-product catalog-product" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span><strong>{row.title}</strong>
        <small>{labels[row.category]} · {row.capacity ? row.capacity.join(' ') + ' package' : 'Capacity unresolved'} · Through {dateLabel(through)}</small>
      </span>
      <span className="market-low"><b>{price(row.low)}{row.low !== row.high && ' – ' + price(row.high)}</b>
        <small>{row.history.length} dated price{row.history.length === 1 ? '' : 's'} · {open ? 'Hide' : 'Show'} ZIPs</small>
      </span>
    </button>
    {open && <div className="market-detail">
      {row.history.map(d => <p key={d.date + '/' + d.cents}>
        <time dateTime={d.date}>{dateLabel(d.date)}</time><strong>{price(d.cents)}</strong>
        <span>{d.zips.join(', ')}</span>
      </p>)}
    </div>}
  </article>;
}

export function RegionalPrices() {
  const [filters, setFilters] = useState(defaults);
  const [offset, setOffset] = useState(0);
  const change = (key: keyof typeof defaults, value: string) => {
    setOffset(0);
    setFilters(f => ({ ...f, [key]: value }));
  };
  const params = new URLSearchParams({ offset: String(offset) });
  for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
  const { data, status, prior } = useReport<Result>('/api/market/regional?' + params);
  const coverage = (data ?? prior)?.coverage;
  return <section id="regional-prices" aria-labelledby="regional-heading">
    <header className="market-heading">
      <div><small>UNITED STATES · USD · HISTORICAL</small>
        <h1 id="regional-heading">Regional asking prices</h1>
        <p>CostInflation Team · July 13 – August 18, 2026.</p>
      </div>
      {coverage && <div className="market-totals">
        <span><b>{coverage.observations.toLocaleString()}</b>Dated prices</span>
        <span><b>{coverage.regionalObservations.toLocaleString()}</b>ZIP observations</span>
      </div>}
    </header>
    <p>Identical titles can cover several variants. Equal prices for the same title and day appear once with all matching ZIPs.
      Seller, stock, delivery and tax are unknown.</p>
    <section className="market-controls catalog-controls" aria-label="Regional filters">
      <label>Title contains<input type="search" maxLength={120} placeholder="DDR5 2x16GB, 990 PRO…" value={filters.q}
        onChange={e => change('q', e.target.value)} /></label>
      <label>Category<select value={filters.category} onChange={e => change('category', e.target.value)}>
        <option value="">All three</option>
        {['ram', 'ssd', 'hdd'].map(id => <option key={id} value={id}>{labels[id as keyof typeof labels]}</option>)}
      </select></label>
      <label>ZIP market<select value={filters.zip} onChange={e => change('zip', e.target.value)}>
        <option value="">All markets</option>
        {Object.entries(coverage?.markets ?? {}).map(([zip, name]) => <option key={zip} value={zip}>{zip} · {name}</option>)}
      </select></label>
      <label>Sample date<select value={filters.date} onChange={e => change('date', e.target.value)}>
        <option value="">All dates</option>
        {coverage?.dates.map(d => <option key={d} value={d}>{d}</option>)}
      </select></label>
      <label>Sort by<select value={filters.order} onChange={e => change('order', e.target.value)}>
        <option value="recent">Latest sample</option><option value="low">Lowest ask</option>
      </select></label>
      <button type="button" onClick={() => { setOffset(0); setFilters(defaults); }}>Reset</button>
    </section>
    {status}
    {data && <>
      <div className="market-caption" role="status">
        <span>{data.total.toLocaleString()} titles · {data.observations.toLocaleString()} dated prices · {data.regionalObservations.toLocaleString()} ZIP observations</span>
        <span>Price range within filters · Select a title for dates and locations</span>
      </div>
      {data.total === 0 && <p>No sample matches these filters. A missing record gives no evidence of stock.</p>}
      {data.items.map(row => <RegionalItem key={row.category + row.title} row={row} />)}
      {data.total > 0 && <div className="market-pager">
        <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
        <span>{offset + 1}–{offset + data.items.length} of {data.total}</span>
        <button disabled={offset + data.items.length >= data.total} onClick={() => setOffset(offset + 25)}>Next</button>
      </div>}
      <p className="market-credit">Adapted from five <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a> files.
        {Object.entries(data.coverage.sources).map(([key, s]) => <span key={key}> · <a
          href={'https://huggingface.co/datasets/' + s.repo + '/tree/' + s.revision}>{labels[key as keyof typeof labels]}</a></span>)}
        {' '}· {data.coverage.unknownCapacity.toLocaleString()} ZIP observations lack resolved capacity.
        {' '}We excluded {data.coverage.rejected.toLocaleString()} system observations labeled as DDR5. These 12 markets cannot establish national prices.</p>
    </>}
  </section>;
}
