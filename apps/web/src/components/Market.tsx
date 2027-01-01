import { useCallback, useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';
import { categories, initialFilters, marketUrl, price, dateLabel, segments, releaseLabel } from '../lib/market.js';
import type { MarketPage, PriceHistory, PriceRow } from '../lib/market.js';
import './market.css';

function useReport<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<T>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url, error: true }); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, retry]);
  const refresh = useCallback(() => setRetry(n => n + 1), []);
  const current = result?.url === url;
  const error = current && result?.error;
  return {
    refresh,
    data: current ? result?.data : undefined,
    prior: result?.data,
    status: error ? <p role="alert">Could not load the market archive. <button onClick={() => {
      setResult(undefined); setRetry(n => n + 1);
    }}>Retry</button></p> : !current ? <p role="status">Loading historical prices…</p> : null,
  };
}

function Trend({ values }: { values: (number | null)[] }) {
  return <svg className="market-line" viewBox="0 0 100 28" role="img" aria-label={'Monday to Sunday lows, ' + values.map(price).join(', ')}>
    {segments(values).map((line, i) => <g key={i}>
      <polyline points={line.map(p => p.x + ',' + p.y).join(' ')} stroke="currentColor" strokeWidth="1.8" fill="none" />
      <circle cx={line.at(-1)!.x} cy={line.at(-1)!.y} r="2.3" fill="currentColor" />
    </g>)}
  </svg>;
}

function Timeline({ row }: { row: PriceRow }) {
  const report = useReport<PriceHistory>('/api/market/' + row.id + '?week=' + row.week);
  return <div className="market-detail">
    <p><a href={row.url} target="_blank" rel="noreferrer">Product reference ↗</a>
      {row.upc && <span>UPC / EAN {row.upc}</span>}
      <span>Sunday retailer median {row.medianUSD == null ? 'unknown' : price(Math.round(row.medianUSD * 100))}</span>
    </p>
    {row.previousCents != null && <p>Prior close used for change {price(row.previousCents)} · The publisher may correct past matches. Daily history shows original releases.</p>}
    {report.status}
    {report.data?.weeks.map(({ week, days, source }) => <div className="market-week" key={week}>
      <a href={source} target="_blank" rel="noreferrer">{week} ↗</a>
      <div className="market-days">{days.map(d => <div key={d.date}>
        <time dateTime={d.date}>{d.date.slice(5).replace('-', '/')}</time>
        <b>{price(d.cents)}</b>
        <small>{d.store || (d.retailers ? 'Price missing' : 'No reported stock')}</small>
      </div>)}</div>
    </div>)}
    <small>Weekdays run Monday to Sunday in US Eastern time. Missing weeks have no comparable sample.</small>
  </div>;
}

function Product({ row }: { row: PriceRow }) {
  const [open, setOpen] = useState(false);
  return <article>
    <button type="button" className="market-grid market-product" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="market-name"><strong>{row.name}</strong>
        <small>{row.mpn || row.maker} · {dateLabel(row.end)}</small>
      </span>
      <span className="market-low"><b>{price(row.cents)}</b>
        <small>{row.store ?? (row.retailers ? 'Price missing' : 'No reported stock')}</small>
      </span>
      <span className={row.delta === null || row.delta === 0 ? '' : row.delta < 0 ? 'market-down' : 'market-up'}>
        {row.delta === null ? '—' : (row.delta > 0 ? '+' : '') + price(row.delta)}
      </span>
      <Trend values={row.trend} />
      <span aria-hidden="true">{open ? '−' : '+'}</span>
    </button>
    {open && <Timeline row={row} />}
  </article>;
}

export function Market() {
  const [filters, setFilters] = useState(initialFilters);
  const [offset, setOffset] = useState(0);
  const { data, prior, status, refresh } = useReport<MarketPage>(marketUrl(filters, offset));
  const coverage = (data ?? prior)?.coverage;
  const updates = (data ?? prior)?.updates;
  const label = releaseLabel(updates);
  useEffect(() => {
    if (!data || !updates || updates.state === 'off' || updates.state === 'unavailable') return;
    // Re-read the local summary near an expected update, never the publisher.
    const ms = updates.state === 'running' || updates.state === 'waiting' ? 15_000
      : Math.max(60_000, Math.min(3_600_000, updates.next - Date.now() + 65_000));
    const timer = setTimeout(refresh, ms);
    return () => clearTimeout(timer);
  }, [data, updates, refresh]);
  const change = (key: keyof typeof initialFilters, value: string) => {
    setOffset(0);
    setFilters(f => ({ ...f, [key]: value }));
  };
  const reset = () => { setOffset(0); setFilters(initialFilters); };
  return <main className="market">
    <header className="market-heading">
      <div><small>UNITED STATES · USD</small><h1>Hardware price history</h1>
        <p>Weekly releases from <a href="https://pricify.ai" target="_blank" rel="noreferrer">Pricify (pricify.ai)</a>
          {coverage && <> through {dateLabel(coverage.through)}</>}. Historical asking prices exclude delivery and tax.</p>
      </div>
      {coverage && <div className="market-totals">
        <span><b>{coverage.products.toLocaleString()}</b>Products</span>
        <span><b>{coverage.observations.toLocaleString()}</b>Daily lows</span>
      </div>}
    </header>
    {label && <p role="status">{label}</p>}
    {coverage && coverage.ignored > 0 && <p role="alert">{coverage.ignored} invalid update(s) ignored. Showing validated releases.</p>}
    {coverage && coverage.retention.omitted > 0 && <p role="status">
      Showing {coverage.retention.loaded} downloaded releases alongside the bundled history.
      {' '}{coverage.retention.omitted} older file(s) remain on disk. The update window holds up to {coverage.retention.limit} weeks.
    </p>}
    <section aria-label="Price filters" className="market-controls">
      <label>Product or part number<input value={filters.q} type="search" maxLength={120} placeholder="DDR5 2x16GB, Ryzen 9…"
        onChange={e => change('q', e.target.value)} /></label>
      <label>Category<select value={filters.category} onChange={e => change('category', e.target.value)}>
        <option value="">All parts</option>
        {Object.entries(categories).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Week ending<select value={filters.week} onChange={e => change('week', e.target.value)}>
        <option value="">Latest week</option>
        <option value="all">Last week per part</option>
        {coverage?.weeks.map(w => <option key={w.week} value={w.week}>{dateLabel(w.through)}</option>)}
      </select></label>
      <label>Closing low at<select value={filters.store} onChange={e => change('store', e.target.value)}>
        <option value="">All stores</option>
        {coverage?.stores.map(s => <option key={s}>{s}</option>)}
      </select></label>
      <label>Max USD<input type="number" min="0" step="0.01" max="10000000" placeholder="Any" value={filters.max}
        onChange={e => change('max', e.target.value)} /></label>
      <label>Sort by<select value={filters.order} onChange={e => change('order', e.target.value)}>
        <option value="price">Lowest first</option><option value="drop">Price drops only</option><option value="name">Product name</option>
      </select></label>
      <button type="button" onClick={reset}>Reset</button>
    </section>
    <div className="market-caption">
      <span role="status">{data ? data.total.toLocaleString() + ' matching products' : 'Market archive'}</span>
      <span>Choose a row for daily prices and sources. Stock may have changed.</span>
    </div>
    {status}
    {data && (data.items.length === 0 ? <div className="market-empty">
      <h2>No products match these filters</h2><p>Try another week or remove the price limit. Only selected popular models appear in each release.</p>
      <button onClick={reset}>Show latest release</button>
    </div> : <>
      <div className="market-grid market-labels" aria-hidden="true"><span>Product</span><span>Sunday low</span>
        <span>vs. prior week</span><span>Daily lows</span><span /></div>
      {data.items.map(row => <Product key={row.id + row.week} row={row} />)}
      <div className="market-pager">
        <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
        <span>{offset + 1}–{offset + data.items.length} of {data.total}</span>
        <button disabled={offset + data.items.length >= data.total} onClick={() => setOffset(offset + 25)}>Next</button>
      </div>
    </>)}
    <p className="market-credit">Adapted from <a href="https://pricify.ai">Pricify (pricify.ai)</a> under <a
      href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Overlapping records are combined.
      One daily low per product. A dash means no comparable prior close. These figures cannot verify a live offer or a sale.</p>
  </main>;
}
