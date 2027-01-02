import { currencyDigits, nativeQuote, quoteReview, type Exclusion, type Listing } from '@pc-scout/core';
import { formatPrice } from '../lib/format.js';

const names = {item:'As listed',shipping:'Shipping',premium:'Buyer premium',freight:'Additional freight',
  tax:'Tax',duty:'Duty',fees:'Other fees'};

const reasons:Record<Exclusion,string> = {
  format:'Only fixed asking prices qualify. Bids and buy-now terms are separate.',
  pack:'Multiple or uncertain sale units.',review:'Check what is included in this price.',
  amount:'Price or stock unavailable.',premium:'Additional buyer premium.',
  pickup:'Pickup only.',shipping:'Shipping missing or in a different currency.',
  destination:'No explicit quote for this destination.',incomplete:'Incomplete charges.',
  currency:'No conversion for the requested currency.',condition:'Unknown condition.',
};

export function QuoteComparison({listing}:{listing:Listing}) {
  const q = nativeQuote(listing);
  const show = (n:number)=>formatPrice({amount:n / 10 ** currencyDigits(q.currency),currency:q.currency});
  const comparison = listing.score.comparison;
  const review = quoteReview(listing);
  const final = !review && listing.listingType === 'fixed' && q.destination && q.totalMinor !== undefined;
  const ranked = comparison?.basis==='delivered' && comparison.amount;
  return <>
    {review && <div className="offer-meta">{review}</div>}
    {comparison?.excluded && <div className="offer-meta">Unranked · {reasons[comparison.excluded]}</div>}
    <details className="other-offers">
    <summary>Cost details · {ranked ? 'Delivered to '+q.destination+' · '+formatPrice(ranked) :
      final ? 'Quoted to '+q.destination : 'Delivered cost unconfirmed'}</summary>
    <div>{q.currency} · {q.saleUnits??'Unknown'} per offer · Stock {q.stock??'unknown'} · Returns {q.returns??'unknown'}</div>
    {(Object.keys(names) as Array<keyof typeof names>).map(key=>{
      const n = q.amounts[key];
      const value = n !== undefined ? show(n) :
        key === 'premium' && listing.buyerPremiumPercent !== undefined ? listing.buyerPremiumPercent+'% · amount unknown' :
        key === 'shipping' && listing.shipping.localPickupOnly ? 'Pickup only' : 'Unknown';
      return <div key={key}>{names[key]} · {value}</div>;
    })}
    {final && <strong>Native total to {q.destination} · {show(q.totalMinor!)}</strong>}
    {listing.score.fxAsOf !== undefined && <div>{listing.score.fxAsOf === null ? 'No current FX rates' :
      'FX publication · '+new Date(listing.score.fxAsOf).toISOString().slice(0,10)+' UTC'}</div>}
    <div>Native amounts per offer. Confirm the selected variant, final charges and return terms at the source.</div>
  </details></>;
}
