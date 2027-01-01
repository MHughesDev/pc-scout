import { useEffect, useState } from 'react';
import { CONDITION_LABELS, PART_CATEGORY_LABELS } from '@pc-scout/core';
import { useInventory } from '../hooks/useInventory.js';
import { observedAt, observedStatus, priceKind, readInventory, shippingLabel } from '../lib/inventory.js';
import type { ObservedOffer, Summary } from '../lib/inventory.js';
import { formatPrice, safeOutboundUrl } from '../lib/format.js';
import './inventory.css';

function Totals({ refresh }: { refresh: number }) {
  const [summary, setSummary] = useState<Summary>();
  useEffect(() => {
    const controller = new AbortController();
    void readInventory<Summary>('/api/collection/summary', controller.signal)
      .then(data => { if (!controller.signal.aborted) setSummary(data); })
      .catch(() => { if (!controller.signal.aborted) setSummary(undefined); });
    return () => controller.abort();
  }, [refresh]);
  return summary ? (
    <div className="inv-totals">
      <span><b>{summary.offers.toLocaleString()}</b> offers</span>
      <span><b>{summary.observations.toLocaleString()}</b> observations</span>
      <span><b>{summary.runs.toLocaleString()}</b> live searches</span>
    </div>
  ) : null;
}

function Options({ labels }: { labels: Record<string, string> }) {
  return <>{Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</>;
}

function PageControls({ result }: { result: ReturnType<typeof useInventory> }) {
  if (result.loading) return <p role="status">Reading saved offers…</p>;
  if (result.error) return <p role="alert">{result.error} <button onClick={result.retry}>Retry</button></p>;
  return result.page?.next ? <button className="inv-more" onClick={result.more}>Load older observations</button> : null;
}

function Offer({ row }: { row: ObservedOffer }) {
  const d = row.data;
  const href = safeOutboundUrl(d.url);
  const condition = d.condition ? CONDITION_LABELS[d.condition] : 'Condition unknown';
  return (
    <article className="inv-offer">
      <div>
        <div className="inv-meta">{row.provider} · {condition} · {observedStatus(row)}</div>
        <h3>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{d.title} ↗</a> : d.title}</h3>
        <div className="inv-meta">Last seen {observedAt(row.lastSeenMs)}</div>
      </div>
      <div className="inv-amount">
        <span>{priceKind(d)}</span>
        <strong>{formatPrice(d.price)} <small>{d.price.currency}</small></strong>
        <span>{shippingLabel(d)}</span>
      </div>
    </article>
  );
}

function Offers({ filters }: { filters: string }) {
  const result = useInventory(filters);
  return <>
    {result.page?.items.length === 0 && (
      <div className="inv-empty">
        <h3>{filters ? 'No saved offers match these filters' : 'No live offers saved yet'}</h3>
        <p>{filters ? 'Try another source or a wider time range.' : 'Run a live search to start collecting price history. Demo results stay out of inventory.'}</p>
      </div>
    )}
    {result.page?.items.map(row => <Offer key={row.offerId} row={row} />)}
    <PageControls result={result} />
  </>;
}

export function Inventory() {
  const [filters, setFilters] = useState('');
  const [refresh, setRefresh] = useState(0);
  function reload(query: string) {
    setFilters(query);
    setRefresh(n => n + 1);
  }
  return (
    <main className="inventory">
      <div className="inv-heading">
        <div>
          <h1>Saved inventory</h1>
          <p>Previously observed offers. Check the original listing for current stock and pricing.</p>
        </div>
        <Totals refresh={refresh} />
      </div>
      <form className="inv-filter" onReset={() => reload('')} onSubmit={event => {
        event.preventDefault();
        const params = new URLSearchParams();
        for (const [key, value] of new FormData(event.currentTarget)) {
          const text = String(value).trim();
          if (!text) continue;
          if (key === 'days') params.set('since', String(Date.now() - Number(text) * 86_400_000));
          else params.set(key, text);
        }
        reload(params.toString());
      }}>
        <label>Title<input name="q" maxLength={120} type="search" placeholder="DDR5, gaming PC…" /></label>
        <label>Source ID<input name="provider" maxLength={100} placeholder="ebay-us" /></label>
        <label>Category<select name="category"><option value="">All categories</option><Options labels={PART_CATEGORY_LABELS} /></select></label>
        <label>Condition<select name="condition"><option value="">Any condition</option><Options labels={CONDITION_LABELS} /></select></label>
        <label>Last observed<select name="days"><option value="">All time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label>
        <button type="submit">Apply filters</button>
        <button type="reset">Reset</button>
      </form>
      <Offers filters={filters} key={refresh} />
    </main>
  );
}
