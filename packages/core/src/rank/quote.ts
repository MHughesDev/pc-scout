import type { DeliveryCharges, Listing, Money } from '../types/listing.js';
import { currencyDigits, knownCurrency } from '../normalize/money.js';

function minor(value: Money | undefined, currency: string): number | undefined {
  if (!value || value.currency !== currency || !knownCurrency(currency) || value.amount < 0) return;
  const factor = 10 ** currencyDigits(currency);
  const units = Math.round(value.amount * factor);
  return Number.isSafeInteger(units) && units / factor === value.amount ? units : undefined;
}

export function normalizeCharges(input: DeliveryCharges | undefined, currency: string): DeliveryCharges | undefined {
  if (!input || typeof input.destination !== 'string' || !/^[A-Z]{2}$/.test(input.destination)) return;
  const result: DeliveryCharges = {destination:input.destination};
  for (const key of ['freight','tax','duty','fees'] as const) {
    const value = input[key];
    if (value && minor(value,currency) !== undefined) result[key] = {amount:value.amount,currency};
  }
  if (input.returns === 'accepted' || input.returns === 'final') result.returns = input.returns;
  return result;
}

/** One native sale unit. No division by stock, modules, or lot size. Freight
 * is incremental to shipping. An absolute premium already includes its rate. */
export function nativeQuote(l: Listing) {
  const currency = l.price.currency;
  const {charges, free, cost, localPickupOnly} = l.shipping;
  const item = minor(l.price,currency);
  const shipping = localPickupOnly ? undefined : cost ? minor(cost,currency) : free ? 0 : undefined;
  const premium = minor(l.buyerPremium,currency);
  const amounts = { item, shipping, premium, freight:minor(charges?.freight,currency),
    tax:minor(charges?.tax,currency), duty:minor(charges?.duty,currency), fees:minor(charges?.fees,currency) };
  const missing = Object.entries(amounts).filter(([,n])=>n===undefined).map(([key])=>key);
  const sum = Object.values(amounts).reduce<number>((n,value)=>n+(value??0),0);
  const totalMinor = !missing.length && Number.isSafeInteger(sum) ? sum : undefined;
  const destination = charges?.destination;
  const matches = destination && l.shipping.shipsTo?.includes(destination);
  const saleUnits = l.lotSize ?? (l.isLot || l.flags.includes('lot') ? undefined : l.specs.kind === 'part' ?
    l.specs.quantity ?? 1 : 1);
  return {currency, amounts, missing, totalMinor, saleUnits, destination:matches?destination:undefined,
    returns:charges?.returns, stock:l.quantity};
}
