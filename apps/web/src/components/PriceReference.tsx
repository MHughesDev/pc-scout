import { useEffect, useState } from 'react';
import { readInventory, type ObservedOffer } from '../lib/inventory.js';
import { dateLabel, price } from '../lib/market.js';
import { safeOutboundUrl } from '../lib/format.js';

type Reference = { offerId: number; observationId: number } & (
  { status: 'review' | 'excluded'; reason: string } |
  { status: 'matched'; name: string; mpn: string | null; gtin: string | null; matchedBy: string[];
    date: string; week: string; source: string; url: string; cents: number | null; store: string | null }
);

const reasons: Record<string, string> = {
  catalog_review: 'The catalog has no automatic match for this offer.',
  incomparable_offer: 'Only comparable new US parts with fixed USD prices qualify.',
  multiple_items: 'This offer may include multiple items.',
  identity_evidence: 'The part identifiers or specifications need review.',
  no_reference: 'No matching part identifier appears in the loaded archive.',
  no_prior_release: 'No matching release was available when this offer was recorded.',
  ambiguous_identifiers: 'The identifiers point to more than one product.',
  revised_identifiers: 'The publisher revised this product’s identifiers.',
  variant_mismatch: 'The hardware variants or identifiers differ.',
  missing_kit_layout: 'The memory kit layout is unconfirmed.',
};

export function PriceReference({ offer }: { offer: ObservedOffer }) {
  const [result, setResult] = useState<Reference | null>();
  const { offerId, observationId } = offer;
  useEffect(() => {
    const controller = new AbortController();
    const url = '/api/inventory/' + offerId + '/reference?observationId=' + observationId;
    void readInventory<Reference>(url, controller.signal)
      .then(r => {
        if (!controller.signal.aborted) setResult(r.offerId === offerId && r.observationId === observationId ? r : null);
      })
      .catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [offerId, observationId]);

  if (result === undefined) return <p role="status">Checking historical part identifiers…</p>;
  if (!result) return <p role="alert">Reference lookup failed. Refresh your inventory to retry.</p>;
  if (result.status !== 'matched') return <p>Historical reference unavailable. {reasons[result.reason]}</p>;
  return <section aria-label="Historical retail reference" className="inv-reference">
    <strong>{result.cents === null ? 'Sunday price unavailable' : price(result.cents) + ' USD'}
      {' · '}{dateLabel(result.date)}{result.store && ' · ' + result.store}</strong>
    <p><a href={safeOutboundUrl(result.url)} target="_blank" rel="noreferrer">{result.name} ↗</a>
      {' · '}Matched by {result.matchedBy.join(' + ')}
      {result.mpn && ' · MPN ' + result.mpn}{result.gtin && ' · GTIN ' + result.gtin}</p>
    <p>Historical US retail asking price before delivery and tax. Availability may have changed.
      {' '}Adapted from <a href="https://pricify.ai" target="_blank" rel="noreferrer">Pricify (pricify.ai)</a>
      {' · '}<a href={safeOutboundUrl(result.source)} target="_blank" rel="noreferrer">{result.week} release ↗</a>
      {' · '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></p>
  </section>;
}
