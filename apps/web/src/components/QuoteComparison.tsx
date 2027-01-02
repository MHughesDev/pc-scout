import { currencyDigits, nativeQuote, type Listing } from '@pc-scout/core';
import { formatPrice } from '../lib/format.js';

const names = {item:'As listed',shipping:'Shipping',premium:'Buyer premium',freight:'Additional freight',
  tax:'Tax',duty:'Duty',fees:'Other fees'};

export function QuoteComparison({listing}:{listing:Listing}) {
  const q = nativeQuote(listing);
  const show = (n:number)=>formatPrice({amount:n / 10 ** currencyDigits(q.currency),currency:q.currency});
  const final = listing.listingType === 'fixed' && q.destination && q.totalMinor !== undefined;
  return <details className="other-offers">
    <summary>Cost details · {final ? 'Quoted to '+q.destination : 'Delivered cost unconfirmed'}</summary>
    <div>{q.currency} · {q.saleUnits??'Unknown'} per offer · Stock {q.stock??'unknown'} · Returns {q.returns??'unknown'}</div>
    {(Object.keys(names) as Array<keyof typeof names>).map(key=>{
      const n = q.amounts[key];
      const value = n !== undefined ? show(n) :
        key === 'premium' && listing.buyerPremiumPercent !== undefined ? listing.buyerPremiumPercent+'% · amount unknown' :
        key === 'shipping' && listing.shipping.localPickupOnly ? 'Pickup only' : 'Unknown';
      return <div key={key}>{names[key]} · {value}</div>;
    })}
    {final && <strong>Delivered to {q.destination} · {show(q.totalMinor!)}</strong>}
    {listing.score.fxAsOf !== undefined && <div>{listing.score.fxAsOf === null ? 'No current FX rates' :
      'FX publication · '+new Date(listing.score.fxAsOf).toISOString().slice(0,10)+' UTC'}</div>}
    <div>Native amounts per offer. Check final charges and return terms at the source.</div>
  </details>;
}
