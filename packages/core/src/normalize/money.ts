import type { Money } from '../types/listing.js';

/**
 * Currency handling.
 *
 * Rates are a static fallback so the system is never blocked on a network
 * call; the server refreshes them from a free public endpoint on boot and
 * injects the result with `setRates`. All rates are expressed per 1 USD.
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

export function setRates(rates: Record<string, number>): void {
  RATES = { ...RATES, ...rates, USD: 1 };
}

export function getRates(): Readonly<Record<string, number>> {
  return RATES;
}

export function knownCurrency(code: string): boolean {
  return code.toUpperCase() in RATES;
}

export function convert(money: Money, to: string): Money {
  const from = money.currency.toUpperCase();
  const target = to.toUpperCase();
  if (from === target) return money;
  const fromRate = RATES[from];
  const toRate = RATES[target];
  if (!fromRate || !toRate) return money;
  return { amount: round2((money.amount / fromRate) * toRate), currency: target };
}

export function addMoney(a: Money, b: Money | undefined): Money {
  if (!b) return a;
  const converted = convert(b, a.currency);
  return { amount: round2(a.amount + converted.amount), currency: a.currency };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const SYMBOLS: Record<string, string> = {
  $: 'USD', '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', '₽': 'RUB',
  '₩': 'KRW', '₪': 'ILS', '₺': 'TRY', '₴': 'UAH', R$: 'BRL', 'C$': 'CAD',
  'A$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', CHF: 'CHF', kr: 'SEK', zł: 'PLN',
};

/**
 * Parse a price out of arbitrary provider text. Handles both decimal
 * conventions: "1.234,56" (European) and "1,234.56" (US/UK).
 */
export function parsePrice(input: string | number | null | undefined, fallbackCurrency = 'USD'): Money | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? { amount: round2(input), currency: fallbackCurrency } : null;

  const text = String(input).trim();
  if (!text) return null;

  let currency = fallbackCurrency;
  const iso = text.match(/\b([A-Z]{3})\b/);
  if (iso && knownCurrency(iso[1]!)) currency = iso[1]!.toUpperCase();
  else {
    for (const [sym, code] of Object.entries(SYMBOLS)) {
      if (text.includes(sym)) { currency = code; break; }
    }
  }

  const numeric = text.replace(/[^\d.,-]/g, '');
  if (!numeric) return null;

  const lastComma = numeric.lastIndexOf(',');
  const lastDot = numeric.lastIndexOf('.');
  let cleaned: string;
  if (lastComma > lastDot) {
    // European: dots group thousands, comma is the decimal separator.
    cleaned = numeric.replace(/\./g, '').replace(',', '.');
  } else {
    cleaned = numeric.replace(/,/g, '');
  }
  const amount = Number.parseFloat(cleaned);
  if (!Number.isFinite(amount)) return null;
  return { amount: round2(amount), currency };
}

export function formatMoney(money: Money, locale = 'en-US'): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: money.currency,
      maximumFractionDigits: money.amount >= 1000 ? 0 : 2,
    }).format(money.amount);
  } catch {
    return `${money.amount.toFixed(2)} ${money.currency}`;
  }
}
