/** A direct quote in target major units per source major unit. */
export interface FxSnapshot {
  source: string;
  from: string;
  to: string;
  asOf: number;
  rate: string;
}

/** All charges are for the entire order, expressed in the item's original currency. */
export interface Costs {
  destination: string;
  quantity: number;
  shipping: { min: number; max: number } | null;
  tax: number | null;
  duty: number | null;
  fees: number | null;
  /** Separate from fees when applicable. Null means unpriced. */
  premium?: number | null;
  revision?: {
    terms: 'confirmed' | 'estimate' | 'pickup' | 'excluded' | 'expired';
    recordedMs: number;
    effectiveMs: number;
    expiresMs: number;
    taxBase: string[];
    taxMax: number | null;
    nativeMinor: Record<string, number | null>;
  };
}

export interface DeliveredCost {
  status: 'complete' | 'incomplete' | 'invalid';
  totalMinor: number | null;
  minMinor: number | null;
  maxMinor: number | null;
  itemMinor: number | null;
  reasons: string[];
  fx: FxSnapshot | null;
  fxAgeMs: number | null;
}

// Pin ISO 4217 minor units, including historical codes needed for replay. ICU display
// defaults vary by version and can suppress fractional amounts (e.g. HUF, COP, IDR).
const digits = new Map<string, number>();
for (const code of 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' ')) digits.set(code, 0);
for (const code of (
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BRL BSD BTN BWP BYN BZD ' +
  'CAD CDF CHF CNY COP CRC CUC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP ' +
  'GMD GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD ' +
  'LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN ' +
  'PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP ' +
  'SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD UYU UZS VES WST XCD XCG YER ZAR ZMW ZWG ZWL'
).split(' ')) digits.set(code, 2);
for (const code of 'BHD IQD JOD KWD LYD OMR TND'.split(' ')) digits.set(code, 3);

export function precision(currency: string): number | null {
  return digits.get(currency) ?? null;
}

function timestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

function label(value: string): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}

export function validFx(fx: FxSnapshot): boolean {
  return !!fx && label(fx.source) && timestamp(fx.asOf) &&
    fx.from !== fx.to && precision(fx.from) !== null && precision(fx.to) !== null &&
    typeof fx.rate === 'string' && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/.test(fx.rate) && /[1-9]/.test(fx.rate);
}

// Parse the stored decimal representation. Multiplying a JS number by 100 can lose a cent.
export function minor(amount: number, places: number): bigint | null {
  if (!Number.isFinite(amount) || amount < 0 || (places > 0 && amount * Number.EPSILON >= 10 ** -places)) return null;
  const [whole, fraction = ''] = String(amount).split('.');
  if (!whole || !/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > places) return null;
  const result = BigInt(whole + fraction.padEnd(places, '0'));
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? result : null;
}

export function deliveredCost(
  amount: number, currency: string, costs: Costs, target: string, at: number,
  fx: FxSnapshot | null, maxAgeMs: number,
): DeliveredCost {
  const snapshot = currency === target ? null : fx;
  const fxAgeMs = snapshot && timestamp(at) && timestamp(snapshot.asOf) ? at - snapshot.asOf : null;
  const empty = { totalMinor: null, minMinor: null, maxMinor: null, itemMinor: null, fx: snapshot, fxAgeMs };
  const reasons: string[] = [];
  function unavailable(reason: string, status: 'invalid' | 'incomplete' = 'invalid'): DeliveredCost {
    return { ...empty, status, reasons: [reason, ...reasons] };
  }

  const from = precision(currency);
  const to = precision(target);
  if (from === null || to === null) return unavailable('unsupported-currency');
  if (!timestamp(at) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) return unavailable('invalid-time');
  if (!costs || !label(costs.destination)) return unavailable('invalid-destination');
  if (!Number.isSafeInteger(costs.quantity) || costs.quantity <= 0) return unavailable('invalid-quantity');
  const item = minor(amount, from);
  if (!item) return unavailable('invalid-item');
  let known = item * BigInt(costs.quantity);
  for (const key of ['tax', 'duty', 'fees', 'premium'] as const) {
    const value = costs[key];
    if (value === undefined) {
      if (key === 'premium') continue;
      return unavailable('invalid-' + key);
    }
    if (value === null) {
      reasons.push('unknown-' + key);
    } else {
      const charge = minor(value, from);
      if (charge === null) return unavailable('invalid-' + key);
      known += charge;
    }
  }
  const { shipping } = costs;
  const bounded = reasons.length === 0 && shipping !== null;
  let low = known;
  let high = known;
  if (shipping === null) {
    reasons.push('unknown-shipping');
  } else {
    const min = minor(shipping?.min, from);
    const max = minor(shipping?.max, from);
    if (min === null || max === null || min > max) return unavailable('invalid-shipping');
    low += min;
    high += max;
    if (min !== max) reasons.push('shipping-range');
  }
  if (costs.revision?.taxMax != null && costs.tax !== null) {
    const lowTax = minor(costs.tax, from);
    const highTax = minor(costs.revision.taxMax, from);
    if (lowTax === null || highTax === null || highTax < lowTax) return unavailable('invalid-tax-range');
    high += highTax - lowTax;
    if (highTax !== lowTax) reasons.push('tax-range');
  }
  if (costs.revision?.terms === 'estimate') reasons.push('quote-estimate');
  if (high > BigInt(Number.MAX_SAFE_INTEGER)) return unavailable('overflow');

  if (currency !== target) {
    if (!snapshot) return unavailable('missing-fx', 'incomplete');
    if (!validFx(snapshot) || snapshot.from !== currency || snapshot.to !== target || fxAgeMs === null) {
      return unavailable('invalid-fx');
    }
    if (fxAgeMs < 0) return unavailable('future-fx', 'incomplete');
    if (fxAgeMs > maxAgeMs) return unavailable('stale-fx', 'incomplete');
  }

  // Convert once at order level, rounding half up in the target minor unit.
  const rate = snapshot?.rate ?? '1';
  const scale = rate.split('.')[1]?.length ?? 0;
  const numerator = BigInt(rate.replace('.', '')) * 10n ** BigInt(to);
  const denominator = 10n ** BigInt(from + scale);
  const convert = (value: bigint) => (value * numerator + denominator / 2n) / denominator;
  if (convert(high) > BigInt(Number.MAX_SAFE_INTEGER)) return unavailable('overflow');
  const itemMinor = Number(convert(item));
  if (!itemMinor) return unavailable('below-precision');
  if (costs.revision && !['confirmed', 'estimate'].includes(costs.revision.terms)) {
    return { ...unavailable('quote-' + costs.revision.terms, 'incomplete'), itemMinor };
  }
  const minMinor = Number(convert(low));
  const maxMinor = bounded ? Number(convert(high)) : null;
  return {
    status: reasons.length ? 'incomplete' : 'complete',
    totalMinor: reasons.length ? null : minMinor,
    minMinor, maxMinor, itemMinor, reasons, fx: snapshot, fxAgeMs,
  };
}
