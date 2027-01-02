import type { Money } from '../types/listing.js';

/**
 * Currency handling.
 *
 * Example rates are used by demos only. A live search pins one dated table
 * through the engine, with USD alone when no publication is usable.
 */
let RATES: Record<string, number> = {
  USD: 1, EUR: 0.92, GBP: 0.79, CAD: 1.36, AUD: 1.52, NZD: 1.64, JPY: 151,
  CHF: 0.88, SEK: 10.5, NOK: 10.7, DKK: 6.9, PLN: 3.95, CZK: 23.2, HUF: 360,
  RON: 4.57, BGN: 1.8, HRK: 6.9, TRY: 33.2, RUB: 92, UAH: 39,
  MXN: 17.1, BRL: 5.1, ARS: 880, CLP: 950, COP: 3900, PEN: 3.75,
  INR: 83.3, CNY: 7.24, HKD: 7.82, TWD: 32.2, KRW: 1340, SGD: 1.35,
  MYR: 4.7, THB: 36.2, IDR: 15700, PHP: 56.3, VND: 24800,
  ZAR: 18.7, AED: 3.67, SAR: 3.75, ILS: 3.7, EGP: 47.5, NGN: 1450, KES: 131,
};

// FX coverage and currency validity are different. Keep the original currency
// for an offer even if the current feed cannot convert it.
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const precision = new Map<string, number>();
export function currencyDigits(code: string): number {
  let places = precision.get(code);
  if (places === undefined) {
    places = new Intl.NumberFormat('en', { style: 'currency', currency: code })
      .resolvedOptions().maximumFractionDigits ?? 2;
    precision.set(code, places);
  }
  return places;
}

function moneyOf(amount: number, code: string): Money | undefined {
  if (!CURRENCIES.has(code) || !Number.isFinite(amount) || amount < 0) return undefined;
  const factor = 10 ** currencyDigits(code);
  const minor = Math.round((amount + Number.EPSILON) * factor);
  if (!Number.isSafeInteger(minor) || (amount > 0 && !minor)) return undefined;
  return { amount: minor / factor, currency: code };
}

export function setRates(rates: Record<string, number>): void {
  const next = { ...RATES };
  for (const [key, rate] of Object.entries(rates)) {
    const code = key.toUpperCase();
    if (CURRENCIES.has(code) && Number.isFinite(rate) && rate > 0) next[code] = rate;
  }
  RATES = { ...next, USD: 1 };
}

type Rates = Readonly<Record<string, number>>;
let searchRates: () => Rates | undefined = () => undefined;

/** The server supplies an async-context reader. Core stays usable in a browser. */
export function useSearchRates(reader: () => Rates | undefined) {
  searchRates = reader;
}

export function getRates(): Rates {
  return { ...(searchRates() ?? RATES) };
}

export function knownCurrency(code: string): boolean {
  return CURRENCIES.has(code.toUpperCase());
}

/** Use for comparisons. Never silently relabel an unconvertible amount. */
export function tryConvert(money: Money, to: string): Money | undefined {
  const from = money.currency.toUpperCase();
  const target = to.toUpperCase();
  if (from === target) return moneyOf(money.amount, target);
  const rates = searchRates() ?? RATES;
  const fromRate = rates[from];
  const toRate = rates[target];
  if (!fromRate || !toRate) return undefined;
  return moneyOf((money.amount / fromRate) * toRate, target);
}

/** Backward compatible display fallback. Check the returned currency. */
export function convert(money: Money, to: string): Money {
  return tryConvert(money, to) ?? money;
}

export function addMoney(a: Money, b: Money | undefined): Money {
  if (!b) return a;
  const converted = tryConvert(b, a.currency);
  const sum = converted && moneyOf(a.amount + converted.amount, converted.currency);
  if (!sum) throw new RangeError('Amounts cannot be combined');
  return sum;
}

const MARKERS: Record<string, string> = {
  'US$': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'AU$': 'AUD', 'A$': 'AUD', 'NZ$': 'NZD',
  'HK$': 'HKD', 'S$': 'SGD', 'R$': 'BRL', 'NT$': 'TWD', 'MX$': 'MXN',
  '£': 'GBP', '€': 'EUR', '₹': 'INR', '₽': 'RUB', '₩': 'KRW', '₪': 'ILS', '₺': 'TRY',
  '₴': 'UAH', 'ZŁ': 'PLN', '₱': 'PHP', '฿': 'THB', '₫': 'VND',
};

function markerCurrency(marker: string, context: string): string | undefined {
  if (marker === '$') {
    return /^(USD|AUD|CAD|NZD|HKD|SGD|MXN|ARS|CLP|COP|TWD)$/.test(context) ? context : 'USD';
  }
  if (marker === '¥') return context === 'CNY' ? 'CNY' : 'JPY';
  if (marker === 'KR') return /^(DKK|NOK|SEK|ISK)$/.test(context) ? context : undefined;
  return MARKERS[marker] ?? (knownCurrency(marker) ? marker : undefined);
}

/** Parse a single price field. Reject ranges, mixed amounts and malformed grouping.
 * A comma or dot before three digits is a grouping separator for two-decimal
 * currencies. Preserve currency-specific precision for three-decimal markets.
 */
export function parsePrice(input: string | number | null | undefined, fallbackCurrency = 'USD'): Money | null {
  const fallback = fallbackCurrency.trim().toUpperCase();
  if (typeof input === 'number') return moneyOf(input, fallback) ?? null;
  if (typeof input !== 'string') return null;
  const text = input.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();
  const parts = /^([^0-9.,]*?)(\d[\d., '’]*|[.,]\d+)([^0-9.,]*)$/.exec(text);
  if (!parts) return null;
  const markers = [parts[1]!.trim(), parts[3]!.trim()].filter(Boolean);
  const context = markers.find(knownCurrency) ?? fallback;
  const code = markers.length ? markerCurrency(markers[0]!, context) : fallback;
  if (!code || !knownCurrency(code) || markers.some((m) => markerCurrency(m, context) !== code)) return null;

  const numeric = parts[2]!.trim();
  const places = currencyDigits(code);
  const idx = Math.max(numeric.lastIndexOf(','), numeric.lastIndexOf('.'));
  const fractional = numeric.slice(idx + 1);
  const decimal = idx >= 0 && fractional.length > 0 &&
    (fractional.length <= places || (places === 0 && /^0{1,2}$/.test(fractional)));
  let whole = decimal ? numeric.slice(0, idx) || '0' : numeric;
  if (decimal && (whole.includes(numeric[idx]!) || !/^\d+$/.test(fractional))) return null;
  if (!/^\d+$/.test(whole)) {
    const grouped = /^[1-9]\d{0,2}([., '’])\d{3}(?:\1\d{3})*$/.test(whole);
    const indian = code === 'INR' && /^[1-9]\d?(?:,\d{2})+,\d{3}$/.test(whole);
    if (!grouped && !indian) return null;
    whole = whole.replace(/\D/g, '');
  }
  const amount = Number(decimal ? whole + '.' + fractional : whole);
  return moneyOf(amount, code) ?? null;
}

export function formatMoney(money: Money, locale = 'en-US'): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency }).format(money.amount);
  } catch {
    return money.amount.toFixed(2) + ' ' + money.currency;
  }
}
