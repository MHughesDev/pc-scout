import { useState } from 'react';
import { price, dateLabel } from '../lib/market.js';
import { useReport } from './useMarketReport.js';

const defaults = { q: '', date: '', seller: '', category: '', gb: '' };
const labels: Record<string, string> = { nvme: 'NVMe SSD', 'sata-ssd': 'SATA SSD', 'ext-ssd': 'External SSD',
  hdd: 'Internal HDD', 'ext-hdd': 'External HDD', microsd: 'microSD', 'ram-ddr4': 'DDR4', 'ram-ddr5': 'DDR5' };

interface Result {
  date: string; total: number; unavailable: boolean;
  coverage: {
    dates: string[]; sellers: string[]; categories: string[]; capacities: number[]; observations: number;
    through: string; duplicates: number; ambiguous: number; inconsistent: number;
  };
  identifiers?: { checked: string; matched: number; identified: number; distinct: number; conflicting: number };
  identifierWarning: boolean;
  items: {
    identifier?: { token: string; shared: boolean };
    name: string; gb: number; seller: string; cents: number; unit: string; unitCents: number;
    category: string; history: { date: string; cents: number }[]; moreHistory: number;
  }[];
}

export function StoragePrices() {
  const [filters, setFilters] = useState(defaults);
  const [offset, setOffset] = useState(0);
  const change = (key: keyof typeof defaults, value: string) => {
    setOffset(0);
    setFilters(f => ({ ...f, [key]: value }));
  };
  const params = new URLSearchParams({ offset: String(offset) });
  for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
  const { data, status, prior } = useReport<Result>('/api/market/storage?' + params);
  const coverage = (data ?? prior)?.coverage;
  return <section id="storage-history" aria-labelledby="storage-heading">
    <header className="market-heading">
      <div><small>UNITED STATES · USD · HISTORICAL</small>
        <h1 id="storage-heading">Storage and RAM prices</h1>
        <p>Daily samples by <a href="https://1tb.us/data/">1TB.us</a>{coverage && ' through ' + dateLabel(coverage.through)}.
          Prices include listed shipping and exclude tax.</p>
      </div>
      {coverage && <div className="market-totals">
        <span><b>{coverage.dates.length}</b>Sample days</span>
        <span><b>{coverage.observations.toLocaleString()}</b>Historical asks</span>
      </div>}
    </header>
    <p>Package capacity covers the whole kit. Seller and title matches can include different variants, especially when titles are shortened.
      Current stock is unknown.</p>
    {data?.unavailable && <p role="alert">Could not read the updated archive. Showing previously loaded or bundled prices.</p>}
    <section className="market-controls catalog-controls" aria-label="Storage filters">
      <label>Title or exact seller ID<input type="search" maxLength={120} placeholder="DDR5 2x16GB, SN850X…" value={filters.q}
        onChange={e => change('q', e.target.value)} /></label>
      <label>Category<select value={filters.category} onChange={e => change('category', e.target.value)}>
        <option value="">All types</option>
        {coverage?.categories.map(key => <option key={key} value={key}>{labels[key]}</option>)}
      </select></label>
      <label>Seller<select value={filters.seller} onChange={e => change('seller', e.target.value)}>
        <option value="">All sellers</option>
        {coverage?.sellers.map(name => <option key={name}>{name}</option>)}
      </select></label>
      <label>GB per pack<select value={filters.gb} onChange={e => change('gb', e.target.value)}>
        <option value="">All sizes</option>
        {coverage?.capacities.map(gb => <option key={gb}>{gb}</option>)}
      </select></label>
      <label>Sample date<select value={filters.date} onChange={e => change('date', e.target.value)}>
        <option value="">Latest day</option>
        {coverage?.dates.map(d => <option key={d}>{d}</option>)}
      </select></label>
      <button type="button" onClick={() => { setOffset(0); setFilters(defaults); }}>Reset</button>
    </section>
    {status}
    {data && <>
      {data.identifierWarning && <p role="alert">Seller item identifiers could not be verified for this date.</p>}
      {data.identifiers && <p>On this day, {data.identifiers.identified} of {data.identifiers.matched} accepted prices have
        a seller item ID ({data.identifiers.distinct} distinct IDs within sellers). 1TB.us checked these prices at {' '}
        <time dateTime={data.identifiers.checked}>{new Date(data.identifiers.checked).toLocaleString()}</time>.
        {data.identifiers.conflicting > 0 && <> Withheld {data.identifiers.conflicting} conflicting IDs.</>}</p>}
      <div className="market-caption" role="status">
        <span>{data.total} asks on {dateLabel(data.date)}</span>
        <span>RAM per GB · Storage per decimal TB</span>
      </div>
      {data.total === 0 && <p>No sample matches these filters. Try another date or seller.</p>}
      {data.items.map(row => <article key={JSON.stringify([data.date, row.name, row.seller, row.gb, row.category])}
        className="catalog-product">
        <div><small>{row.seller} · {labels[row.category]} · {row.gb} GB</small>
          <h2>{row.name}</h2>
          {row.identifier && <p>{row.seller} item ID · {row.identifier.token}
            {row.identifier.shared && ' · This seller ID appears under more than one title.'}</p>}
          <details><summary>Same seller and title · {row.history.length} dates</summary>
            <ol>{row.history.map(d => <li key={d.date}>
              <time dateTime={d.date}>{dateLabel(d.date)}</time><span>{price(d.cents)}</span>
            </li>)}</ol>
            {row.moreHistory > 0 && <p>Choose an earlier date to inspect {row.moreHistory} older prices.</p>}
          </details>
        </div>
        <div className="market-low"><b>{price(row.cents)}</b> · {price(row.unitCents)} / {row.unit}</div>
      </article>)}
      {data.total > 0 && <div className="market-pager">
        <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
        <span>{offset + 1}–{offset + data.items.length} of {data.total}</span>
        <button disabled={offset + data.items.length >= data.total} onClick={() => setOffset(offset + 25)}>Next</button>
      </div>}
      <p className="market-credit">Adapted from <a href="https://1tb.us/data/">1TB.us</a> under <a
        href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Across the archive, removed {data.coverage.duplicates} duplicate
        rows and withheld {data.coverage.ambiguous} ambiguous prices and {data.coverage.inconsistent} specification conflicts.</p>
    </>}
  </section>;
}
