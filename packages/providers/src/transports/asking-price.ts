import type { Money } from '@pc-scout/core';

const codes: Record<string, string> = {
  USD: 'USD', 'US$': 'USD', CAD: 'CAD', 'CA$': 'CAD', 'C$': 'CAD',
  GBP: 'GBP', '£': 'GBP', EUR: 'EUR', '€': 'EUR', AUD: 'AUD', 'AU$': 'AUD',
};
export const closedOrAmbiguous = /\b(?:wtb|buying|wanted|looking to buy|giveaway|sold|traded|expired|closed|price check|out of stock|pending|trade only|retail price|originally paid|purchased for|bought for|msrp)\b|\[pc\]|~~/i;

// Avoid combining separate asks, local/shipped ranges, discounts, former
// prices and ambiguous currencies into one invented offer.
export function askingPrice(input: string, region: string): Money | undefined {
  if (input.length > 50_000) return;
  const text = input.replace(/\u00a0/g, ' ').replace(/\\\$/g, '$');
  const hits = [...text.matchAll(/(\b(?:US\$|CA\$|C\$|AU\$|USD|CAD|GBP|EUR|AUD)|[$£€])\s*(\d[0-9.,]{0,17})(?![0-9.,])|(?<![0-9.,])(\d[0-9.,]{0,17})\s*\b(USD|CAD|GBP|EUR|AUD)\b/gi)];
  if (!hits.length || closedOrAmbiguous.test(text)) return;
  let amount: Money | undefined;
  for (const hit of hits) {
    const symbol = (hit[1] ?? hit[4]!).toUpperCase();
    const currency = symbol === '$' ? region === 'US' ? 'USD' : region === 'CA' ? 'CAD' : undefined : codes[symbol];
    if (!currency) return;
    const value = (hit[2] ?? hit[3]!).replace(/[.,]$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return;
    const price = Number(value.replaceAll(',', ''));
    if (!(price > 0 && price < 1_000_000)) return;
    const start = hit.index ?? 0;
    const before = text.slice(Math.max(0, start - 28), start);
    const after = text.slice(start + hit[0].length);
    if (/(?:\bwas|\bpaid|\bsave|\boff|\bshipping|\bbudget|\bworth|\bdiscount|\bcoupon|\bup to)\s*[:=]?\s*$/i.test(before)
      || /^\s*(?:[-–—/]\s*\d|to\s+\d|(?:off|discount|coupon|saved|extra|per|each|shipping|budget|usd|cad|gbp|eur|aud)\b|[kKmM]\b)/i.test(after)) return;
    if (amount && (amount.currency !== currency || amount.amount !== price)) return;
    amount = { amount: price, currency };
  }
  return amount;
}

