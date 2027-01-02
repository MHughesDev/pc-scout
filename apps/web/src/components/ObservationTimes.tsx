import { EvidenceTrace } from './EvidenceTrace.js';
import { useEffect, useState } from 'react';
import { observedAt, readInventory, type ObservedOffer } from '../lib/inventory.js';

const boundaries = {
  history_limit: 'Older observations exist outside this calculation.',
  time_tie: 'Records with identical timestamps prevented ordering earlier observations.',
  new_series: 'Earlier records differ in identity, currency or listing terms.',
};

interface Times {
  offerId: number;
  observationId: number;
  publishedMs: number | null;
  capturedMs: number | null;
  lastVerifiedMs: number | null;
  lastStockSignalMs: number | null;
  availabilityChangedMs: number | null;
  priceChangedMs: Record<'ask' | 'bid' | 'buy_now', number | null>;
  considered: number;
  verified: number;
  boundary: keyof typeof boundaries | null;
}

function Point({ label, ms }: { label: string; ms: number | null }) {
  return <div><dt>{label}</dt>
    <dd>{ms == null ? 'Unknown' : <time dateTime={new Date(ms).toISOString()}>{observedAt(ms)}</time>}</dd>
  </div>;
}

export function ObservationTimes({ offer }: { offer: Pick<ObservedOffer, 'offerId' | 'observationId'> & { data: Pick<ObservedOffer['data'], 'listingType'> } }) {
  const [times, setTimes] = useState<Times | null>();
  const { offerId, observationId } = offer;
  useEffect(() => {
    const controller = new AbortController();
    const url = '/api/inventory/' + offerId + '/timeline?observationId=' + observationId;
    void readInventory<Times>(url, controller.signal)
      .then(r => {
        if (!controller.signal.aborted) setTimes(r.offerId === offerId && r.observationId === observationId ? r : null);
      })
      .catch(() => { if (!controller.signal.aborted) setTimes(null); });
    return () => controller.abort();
  }, [offerId, observationId]);
  if (times === undefined) return <p role="status">Checking retained observations…</p>;
  if (!times) return <p role="alert">Observation times unavailable. Refresh inventory to retry.</p>;
  return <section aria-label="Observation times">
    <dl className="inv-times">
      <Point label="Published by source" ms={times.publishedMs} />
      <Point label="Last captured" ms={times.capturedMs} />
      <Point label="Last verified read" ms={times.lastVerifiedMs} />
      <Point label="Last stock signal" ms={times.lastStockSignalMs} />
      <Point label="Availability changed" ms={times.availabilityChangedMs} />
      {offer.data.listingType === 'auction' ? <>
        <Point label="Current bid changed" ms={times.priceChangedMs.bid} />
        <Point label="Buy now changed" ms={times.priceChangedMs.buy_now} />
      </> : offer.data.listingType !== 'wanted' && <Point label="Asking price changed" ms={times.priceChangedMs.ask} />}
    </dl>
    <p>{times.verified} verified reads across {times.considered} retained observations.
      {' '}Changes show when a difference was first observed. A verified read alone cannot establish current stock.
      {times.boundary && ' ' + boundaries[times.boundary]}</p>
    <EvidenceTrace offer={offerId} observation={observationId} initial={offer.data.listingType === "auction" ? "bid" : "ask"} />
  </section>;
}
