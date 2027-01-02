import { useEffect, useState } from 'react';
import { observedAt, readInventory, type ObservedOffer } from '../lib/inventory.js';
import { comparisonUrl, formattedMinor, labels, totalLabel, type PricePoint, type ValuationReport } from '../lib/valuation.js';
import './valuation.css';

function Evidence({ point, places }: { point: PricePoint; places: number }) {
  const c = point.charges;
  const fx = point.conversion.fx;
  const proof = point.settlement;
  const shipping = c.shipping ? (c.shipping.min === c.shipping.max ? c.shipping.min : c.shipping.min + '–' + c.shipping.max) : '?';
  return (
    <tr>
      <td>{observedAt(point.at)}<small>{point.provider} · offer {point.offerId} · #{point.observationId}</small></td>
      <td>{labels[point.kind]}<small>{point.original.amount} {point.original.currency} {point.saleSource ?? point.referenceSource}</small>
        {proof && <small>{proof.kind.replaceAll('_', ' ')} · settled {observedAt(proof.settledMs)} · {proof.destination} · paid {formattedMinor(proof.paidMinor, proof.places)} {point.original.currency}</small>}
        {point.possibleMirror && <small>Possible mirror · shared item link</small>}
        {point.outliers.length > 0 && <small>Outlier · {point.outliers.join(' and ')}</small>}
      </td>
      <td>{totalLabel(point.conversion, places)}
        <small>{point.conversion.reasons.join(', ').replaceAll('-', ' ') || point.ineligible || 'Eligible'}</small>
      </td>
      <td>Shipping {shipping} · Tax {c.tax ?? '?'}{c.revision?.taxMax != null && c.revision.taxMax !== c.tax && <>–{c.revision.taxMax}</>} · Duty {c.duty ?? '?'} · Fees {c.fees ?? '?'}
        {c.premium !== undefined && <> · Buyer premium {c.premium ?? '?'}</>}
        {c.revision && <small>Quote {c.revision.terms} · {observedAt(c.revision.effectiveMs)} to {observedAt(c.revision.expiresMs)}
          {' · '}Tax base {c.revision.taxBase.join(' + ') || 'unknown'}</small>}
        {point.advertisedPremium && <small>Advertised premium {point.advertisedPremium.amount} {point.advertisedPremium.currency}</small>}
        {point.advertisedPremiumPercent !== null && <small>Advertised premium {point.advertisedPremiumPercent}%</small>}
        <small>{point.original.currency} · {point.chargeSource ?? (point.referenceSource ? 'Reference only' : proof ? 'Other destination' : 'Listing only')}</small>
        {fx?.reference && <small>Source: ECB statistics · {fx.reference.day} · EUR 1 = {fx.reference.original} {fx.reference.quote}
          {' · '}available {observedAt(fx.reference.availableMs)} · edition {fx.reference.edition.slice(0, 8)}
          {' · '}PC Scout {fx.reference.inverse ? 'inverse and conversion' : 'conversion'} ·{' '}
          <a href="https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html"
            target="_blank" rel="noopener noreferrer">Free ECB data</a></small>}
        {fx && <small>FX {fx.rate} · {fx.source} · {observedAt(fx.asOf)}</small>}
      </td>
    </tr>
  );
}

function Summary({ data, onPage, pending }: {
  data: ValuationReport; onPage: (cursor: string) => void; pending: boolean;
}) {
  const { audit, cheapest, points } = data;
  const [basis, setBasis] = useState<'item' | 'delivered'>('item');
  const offset = data.offset ?? 0;
  const fmt = (v: number | null) => formattedMinor(v, audit.places);
  const exclusions = Object.entries(data.excluded).map(([reason, n]) => n + ' ' + reason).join(' · ');
  return <>
    <p>{observedAt(audit.from)} – {observedAt(audit.through)} · {audit.scope.region ?? 'Unknown market'} · {audit.scope.condition ?? 'Unknown condition'}
      {' · '}{audit.quantity} × listing to {audit.destination} · {audit.currency}</p>
    {data.blocked ? <p role="status">Comparison unavailable. {data.blocked}.</p> : <>
      <div className="valuation-best">
        {cheapest ? <>
          <strong>{fmt(cheapest.conversion.totalMinor)} {audit.currency}</strong>
          <span>Lowest confirmed delivered total · {cheapest.provider} · offer {cheapest.offerId} · #{cheapest.observationId}</span>
        </> : <span>No active offer has a confirmed delivered total for this order.</span>}
      </div>
      <label>Compare <select value={basis} onChange={event => setBasis(event.target.value === 'item' ? 'item' : 'delivered')}>
        <option value="item">Price per listing</option><option value="delivered">Complete delivered orders</option>
      </select></label>
      <div className="inv-scroll" tabIndex={0}>
        <table>
          <thead><tr><th>Market · {audit.currency}</th><th>Offers</th><th>Median</th><th>P10 – P90</th><th>Median change</th><th>Confidence</th><th>Excluded</th></tr></thead>
          <tbody>{data.groups.map(g => {
            const stats = g[basis];
            const trend = stats.depreciation;
            const mix = stats.composition;
            const forecast = stats.forecast;
            return <tr key={g.kind}>
              <td>{labels[g.kind]}</td><td>{stats.count}
                {mix && stats.count > 0 && <small>{mix.sellers} known sellers · {mix.unknownSellers} unknown · {mix.possibleMirrorOffers} possible mirrors</small>}</td>
              <td><strong>{fmt(stats.median)}</strong>
                {stats.excluded.outliers > 0 && <small>Including outliers {fmt(stats.medianIncludingOutliers ?? null)}</small>}</td>
              <td>{stats.count ? fmt(stats.p10) + ' – ' + fmt(stats.p90) : '—'}</td>
              <td>{trend.changePercent === null ? 'Insufficient data' : trend.changePercent + '%'}
                <small>{trend.earlierCount} early · {trend.laterCount} late</small>
                {mix && stats.count > 0 && <small>{mix.paired} paired · {mix.pairedChangePercent === null ? 'change withheld' : mix.pairedChangePercent + '%'}
                  {' · '}{mix.entered} sellers entered · {mix.exited} exited</small>}</td>
              <td>{stats.confidence}<small>{stats.factors.slice(1).join(' · ')}</small>
                {forecast && g.kind === 'ask' && basis === 'item' && <small>Historical test · {forecast.training} training · {forecast.targets} targets
                  {' · '}{forecast.meanAbsoluteErrorMinor === null ? 'error withheld' : 'mean absolute error ' + fmt(forecast.meanAbsoluteErrorMinor)}
                  {forecast.interval && <> · {forecast.interval.inside}/{forecast.targets} in prior range</>}</small>}</td>
              <td>{stats.omitted} missing · {stats.excluded.duplicates} repeats · {stats.excluded.outliers} outliers</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p>Documented sales require a local operator’s verification against a paid receipt or settlement. Awards and estimates are separate unit-price references. The selected quantity applies to all three.</p>
      <p>Each offer contributes once per window. P10–P90 shows the middle 80% of prices. Change compares the two halves of this period with at least three offers each. Confidence reflects the available evidence.</p>
      {exclusions && <p>Other exclusions · {exclusions}</p>}
    </>}
    {points.length > 0 && <details>
      <summary>Price evidence and delivery breakdown ({data.evidenceCount ?? points.length})</summary>
      <p>Native charges apply once per order. A question mark means unknown. Only complete totals on verified active offers qualify. Prices reflect saved observations and may have changed.</p>
      <div className="inv-scroll" tabIndex={0}>
        <table>
          <thead><tr><th>Evidence date</th><th>Original price</th><th>Delivered · {audit.currency}</th><th>Order costs and exchange rate</th></tr></thead>
          <tbody>{points.map(point => <Evidence key={point.id} point={point} places={audit.places} />)}</tbody>
        </table>
      </div>
      {(data.previousCursor || data.nextCursor) && <div>
        <p role="status">{pending ? 'Loading evidence…' : `Evidence ${offset + 1}–${offset + points.length} of ${data.evidenceCount}`}</p>
        <button type="button" disabled={pending || !data.previousCursor}
          onClick={() => data.previousCursor && onPage(data.previousCursor)}>Previous evidence</button>
        <button type="button" disabled={pending || !data.nextCursor}
          onClick={() => data.nextCursor && onPage(data.nextCursor)}>Next evidence</button>
      </div>}
    </details>}
  </>;
}

function Report({ url }: { url: string }) {
  const [data, setData] = useState<ValuationReport>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void readInventory<ValuationReport>(cursor ? url + '&cursor=' + encodeURIComponent(cursor) : url, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setData(result); setPending(false); } })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [url, cursor]);
  if (error) return <p role="alert">{cursor
    ? 'Comparison changed or expired. Choose Compare prices again.'
    : 'Comparison failed. Check the currency and destination or retry with a shorter window.'}</p>;
  return data ? <Summary data={data} pending={pending} onPage={value => { setPending(true); setCursor(value); }} /> : <p role="status">Comparing saved prices…</p>;
}

export function Valuation({ offer }: { offer: ObservedOffer }) {
  const [url, setUrl] = useState('');
  const region = offer.lifecycle?.region;
  return <section className="valuation" aria-label="Market valuation">
    <strong>Market valuation and delivered cost</strong>
    <form className="inv-filter" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setUrl(comparisonUrl(offer.offerId, String(form.get('currency')).toUpperCase(),
        String(form.get('destination')).toUpperCase(), Number(form.get('quantity')), Number(form.get('days')), Date.now()));
    }}>
      <label>Destination<input name="destination" defaultValue={region && region !== '*' ? region : 'US'} required
        pattern="[a-zA-Z]{2}(-[a-zA-Z0-9]{1,12})?" title="Market or zone, e.g. US or US-MO" /></label>
      <label>Currency<input name="currency" required pattern="[A-Za-z]{3}" defaultValue={offer.data.price.currency} /></label>
      <label>Quantity<input name="quantity" type="number" required defaultValue="1" min="1" max="1000" /></label>
      <label>History<select name="days" defaultValue="30">
        {[1, 7, 30, 90, 365].map(days => <option key={days} value={days}>{days} {days === 1 ? 'day' : 'days'}</option>)}
      </select></label>
      <button type="submit">Compare prices</button>
    </form>
    {url && <Report key={url} url={url} />}
  </section>;
}
