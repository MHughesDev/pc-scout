import type { DeliveryCharges, Listing, Money } from '../types/listing.js';
import { currencyDigits, knownCurrency, tryConvert } from '../normalize/money.js';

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

export type PriceBasis = 'item' | 'with_shipping' | 'delivered';
export type Exclusion = 'format' | 'pack' | 'review' | 'amount' | 'premium' | 'pickup' | 'shipping'
  | 'destination' | 'incomplete' | 'currency' | 'condition';
export interface PriceComparison {
  basis: PriceBasis;
  amount?: Money;
  excluded?: Exclusion;
}

export function limitBasis(query:{sort?:string;includeShippingInPrice?:boolean}): PriceBasis {
  return query.sort === 'delivered_price_asc' ? 'delivered' : query.includeShippingInPrice ? 'with_shipping' : 'item';
}

export function quoteReview(l: Listing): string | undefined {
  const title = l.title.slice(0,500);
  if (/\b(?:empty (?:retail )?box|box only|packaging only|no (?:card|computer|processor) included)\b/i.test(title))
    return 'Check whether the offer is packaging only.';
  if (/\b(?:deposit only|deposit for|down payment|reservation fee|preorder deposit)\b/i.test(title))
    return 'Check whether this is a deposit.';
  if (/\b(?:accessory only|cable only|bracket only|replacement (?:pad|fan|cable|box|screws?) for)\b/i.test(title))
    return 'Check whether this is an accessory.';
  const s = l.specs;
  if (s.kind === 'part' && (s.attributeConflicts?.includes('product.packSize') ||
      /\b(?:price (?:is )?per (?:piece|stick|module)|only one (?:stick|module)|sold individually)\b/i.test(title) &&
      (s.memory?.modules??1)>1)) return 'Check the pack size and whether the price covers the whole kit.';
}

/** The same eligibility test drives sorting, price limits, summaries and explanations.
 * Native arithmetic precedes the single conversion using the search's pinned table. */
export function comparePrice(l: Listing, basis: PriceBasis, currency: string, destination?: string): PriceComparison {
  const exclude = (excluded:Exclusion)=>({basis,excluded});
  if (l.listingType !== 'fixed') return exclude('format');
  if (quoteReview(l)) return exclude('review');
  const s = l.specs;
  if (l.isLot || l.flags.includes('lot') || l.flags.includes('bundle') || (l.lotSize??1)!==1 ||
      s.kind === 'part' && ((s.quantity??1)!==1 || Number(s.attributes?.['product.packSize']??1)!==1))
    return exclude('pack');
  if (!(l.price.amount>0) || l.quantity===0) return exclude('amount');
  if (basis !== 'delivered' && (l.buyerPremium?.amount || l.buyerPremiumPercent)) return exclude('premium');
  let amount: Money | undefined = l.price;
  if (basis !== 'item') {
    if (l.shipping.localPickupOnly) return exclude('pickup');
    const q = nativeQuote(l);
    if (q.amounts.shipping===undefined || q.amounts.item===undefined) return exclude('shipping');
    let units = q.amounts.item + q.amounts.shipping;
    if (basis === 'delivered') {
      if (l.conditionKnown===false) return exclude('condition');
      if (!destination || q.destination !== destination) return exclude('destination');
      if (q.totalMinor===undefined) return exclude('incomplete');
      units=q.totalMinor;
    }
    if (!Number.isSafeInteger(units)) return exclude('amount');
    amount = {currency:q.currency,amount:units/10**currencyDigits(q.currency)};
  }
  const converted = tryConvert(amount,currency);
  return converted ? {basis,amount:converted} : exclude('currency');
}
