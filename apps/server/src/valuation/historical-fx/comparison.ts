import { deliveredCost, precision, validFx, type FxSnapshot } from '../cost.js';
import { calendar, parsePublication, type Rate } from './rates.js';
import { ecb, edition } from './edition.js';

function reciprocal(value: string) {
  const power = value.split('.')[1]?.length ?? 0;
  const units = BigInt(value.replace('.', ''));
  const rounded = (10n ** BigInt(power + 12) + units / 2n) / units;
  const text = String(rounded).padStart(13, '0');
  return text.slice(0, -12) + '.' + text.slice(-12);
}

/** Quoted as of the reference day, but eligible only after actual publication
 * evidence. Age starts at day start to avoid overstating freshness. */
export function historicalRate(rows: readonly Rate[], from: string, to: string, at: number, maxAge: number) {
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(maxAge) || maxAge < 0 ||
      from === to || (from !== 'EUR' && to !== 'EUR')) return null;
  const inverse = to === 'EUR';
  let selected: Rate | undefined;
  for (const row of rows) {
    if (row.to !== (inverse ? from : to) || row.availableMs > at) continue;
    if (!selected || row.day > selected.day || (row.day === selected.day && row.availableMs > selected.availableMs)) selected = row;
  }
  if (!selected) return null;
  const effective = calendar(selected.day);
  if (effective > at || at - effective > maxAge) return null;
  const snapshot = { from, to, source: inverse ? 'ECB.statistics.inverse' : 'ECB.statistics',
    rate: inverse ? reciprocal(selected.rate) : selected.rate, asOf: effective,
    reference: { day: selected.day, availableMs: selected.availableMs, edition: selected.edition,
      original: selected.rate, quote: selected.to, inverse } };
  return validFx(snapshot) ? snapshot : null;
}

let release: Rate[] | undefined;
export function bundledRate(from: string, to: string, at: number, maxAge: number): FxSnapshot | null {
  if (at < Date.parse(ecb.captured) || from === to || (from !== 'EUR' && to !== 'EUR')) return null;
  release ??= parsePublication(edition(), ecb.digest, Date.parse(ecb.captured)).rows;
  return historicalRate(release, from, to, at, maxAge);
}

type Price = { at: number; amount: number; currency: string; offer: string; basis: string };
export function matchedMovement(rows: readonly Rate[], a: Price, b: Price, target: string, maxAge: number) {
  if (!a.offer || a.offer !== b.offer || !a.basis || a.basis !== b.basis || a.at >= b.at ||
      a.currency !== b.currency || target === a.currency || precision(target) === null) return null;
  const first = historicalRate(rows, a.currency, target, a.at, maxAge);
  const last = historicalRate(rows, b.currency, target, b.at, maxAge);
  if (!first || !last) return null;
  const costs = { destination: 'item', quantity: 1, shipping: null, fees: null, duty: null, tax: null };
  const convert = (price: number, at: number, fx: FxSnapshot | null) =>
    deliveredCost(price, a.currency, costs, fx ? target : a.currency, at, fx, maxAge).itemMinor;
  const nativeEarly = convert(a.amount, a.at, null), nativeLate = convert(b.amount, b.at, null);
  const early = convert(a.amount, a.at, first), late = convert(b.amount, b.at, last);
  const constant = convert(b.amount, a.at, first);
  if (nativeEarly === null || nativeLate === null || early === null || late === null || constant === null) return null;
  return { nativeChangeMinor: nativeLate - nativeEarly, convertedChangeMinor: late - early,
    atConstantRateMinor: constant - early, currencyEffectMinor: late - constant, first, last };
}
