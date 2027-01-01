import { useEffect, useState } from 'react';
import { CONDITION_LABELS, PART_CATEGORY_LABELS } from '@pc-scout/core';
import { useInventory } from '../hooks/useInventory.js';
import { changeLabel, observedAt, observedStatus, priceKind, readInventory, shippingLabel } from '../lib/inventory.js';
import type { ObservedOffer, Summary } from '../lib/inventory.js';
import { formatPrice, offerDetails, safeOutboundUrl } from '../lib/format.js';
import { ObservationTimes } from './ObservationTimes.js';
import { PriceReference } from './PriceReference.js';
import { Valuation } from './Valuation.js';
import { SourceQuality } from './SourceQuality.js';
import { AuctionArchive } from './AuctionArchive.js';
import { AuctionStatistics } from './AuctionStatistics.js';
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
      <span><b>{summary.runs.toLocaleString()}</b> collection runs</span>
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
  const [open, setOpen] = useState(false);
  const d = row.data;
  const href = safeOutboundUrl(d.url);
  const condition = d.condition ? CONDITION_LABELS[d.condition] : 'Condition unknown';
  return (
    <article className="inv-entry">
      <div className="inv-offer">
      <div>
        <div className="inv-meta">{row.provider} · {condition} · {observedStatus(row)}</div>
        <h3>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{d.title} ↗</a> : d.title}</h3>
        <div className="inv-meta">{[offerDetails(d), d.sellerType !== 'unknown' && d.sellerType,
          d.sellerRating != null && (d.sellerRating * 100).toFixed(1) + '% seller rating',
          d.endsAt ? 'Listed end ' + observedAt(Date.parse(d.endsAt)) : d.endsOn && 'Closing date ' + d.endsOn + ' UTC · time unknown',
        ].filter(Boolean).join(' · ')}</div>
        <div className="inv-meta">
          First seen {observedAt(row.firstSeenMs)} · Last seen {observedAt(row.lastSeenMs)}
          {row.lifecycle && <> · {row.lifecycle.region === '*' ? 'Default' : row.lifecycle.region} freshness window {row.lifecycle.windowMinutes} min</>}
        </div>
      </div>
      <div className="inv-amount">
        <span>{priceKind(d)}</span>
        <strong>{formatPrice(d.price)} <small>{d.price.currency}</small></strong>
        <span>{shippingLabel(d)}</span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close history' : 'Price history'}</button>
      </div>
      </div>
      {open && <Timeline offer={row} />}
    </article>
  );
}

function Timeline({ offer }: { offer: ObservedOffer }) {
  const result = useInventory('', offer.offerId);
  const rows = result.page?.items ?? [];
  const spec = offer.data.specs;
  const ram = spec.memory;
  const details = [
    spec.brand, spec.cpu?.model, spec.gpu?.model, spec.kind === 'part' && spec.mpn,
    ram?.modules && ram.moduleGB ? ram.modules + ' × ' + ram.moduleGB + ' GB' : ram?.totalGB && ram.totalGB + ' GB',
    ram?.type, ram?.speedMTs && ram.speedMTs + ' MT/s',
  ].filter(Boolean);
  return (
    <section className="inv-timeline" aria-label={'Price history for ' + offer.data.title}>
      <header>
        <div>
          <strong>Price history</strong>
          <p>First seen {observedAt(offer.firstSeenMs)} · {offer.provider} / {offer.externalId}</p>
          {details.length > 0 && <p>{details.join(' · ')}</p>}
        </div>
        {offer.data.endsAt && <span>Listed end time {observedAt(Date.parse(offer.data.endsAt))}</span>}
      </header>
      <ObservationTimes key={offer.observationId} offer={offer} />
      {rows.length > 0 && <div className="inv-scroll" tabIndex={0}>
        <table>
          <thead>
            <tr><th>Observed</th><th>Format</th><th>Price</th><th>Change</th><th>With shipping</th><th>Offer details</th></tr>
          </thead>
          <tbody>
            {rows.map((point, i) => {
              const item = point.data;
              const delta = changeLabel(point, rows[i + 1]);
              return (
                <tr key={point.observationId}>
                  <td>{observedAt(point.observedMs)} · #{point.observationId}</td>
                  <td>{priceKind(item)}</td>
                  <td>{formatPrice(item.price)} {item.price.currency}</td>
                  <td>{delta ?? '—'}</td>
                  <td>{item.delivered ? formatPrice(item.delivered) : shippingLabel(item)}</td>
                  <td>{[offerDetails(item),
                    item.listingType === 'auction' && (item.bids != null ? item.bids + ' bids' : 'Bids unknown'),
                    item.buyItNow && 'Buy now ' + formatPrice(item.buyItNow),
                    item.endsAt ? observedAt(Date.parse(item.endsAt)) : item.endsOn && item.endsOn + ' UTC · time unknown',
                  ].filter(Boolean).join(' · ') || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
      {result.page && !rows.length && <p>No observations remain for this offer.</p>}
      <PageControls result={result} />
      {offer.data.kind === 'part' && <PriceReference key={offer.observationId} offer={offer} />}
      <p>Table changes compare adjacent saved prices in the same currency and format, including older unverified observations. Shipping totals exclude fees and tax.</p>
      {offer.data.isLot || offer.data.flags?.includes('lot')
        ? <p>Whole-lot price history is excluded from single-unit valuations.</p>
        : <Valuation offer={offer} />}
    </section>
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
          <p>Availability reflects the last observation. Check the original listing for current stock and pricing.</p>
        </div>
        <Totals refresh={refresh} />
      </div>
      <SourceQuality />
      <AuctionArchive />
      <AuctionStatistics />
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
        <label>Format<select name="format"><option value="">All formats</option><option value="auction">Auction</option>
          <option value="fixed">Fixed price</option><option value="classified">Classified</option>
          <option value="best_offer">Best offer</option></select></label>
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

