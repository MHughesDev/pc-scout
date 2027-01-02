import type { Listing } from './types/listing.js';

export function availabilitySignal(input: unknown): Listing['availability'] {
  if (input === 'active' || input === 'removed' || input === 'unavailable' || input === 'discontinued') return input;
}

export function unavailableOffer(offer: Pick<Listing, 'availability' | 'quantity'>) {
  return offer.quantity === 0 || offer.availability === 'unavailable' || offer.availability === 'removed' ||
    offer.availability === 'discontinued';
}

/** A candidate can still lack a positive stock signal. This never verifies availability. */
export function offerCandidate(offer: Pick<Listing, 'quantity' | 'availability' | 'endsAt' | 'endsOn' | 'listingType'>, now = Date.now()) {
  if (unavailableOffer(offer) || offer.listingType === 'wanted') return false;
  if (offer.endsAt) return Date.parse(offer.endsAt) > now;
  return !offer.endsOn || (validEndDay(offer.endsOn) && !endDayPassed(offer.endsOn, now));
}

export type FreshnessPolicy = ReadonlyMap<string, number>;

/** Comma-separated market=minutes and @provider=minutes overrides. Fail fast on invalid or ambiguous configuration. */
export function parseFreshnessMinutes(input = ''): FreshnessPolicy {
  const values = new Map<string, number>();
  if (!input.trim()) return values;
  for (const pair of input.split(',')) {
    const match = /^([a-z]{2}|\*|@[a-z0-9][a-z0-9_-]{0,99})=(\d{1,2})$/i.exec(pair.trim());
    const key = match?.[1]?.startsWith('@') ? match[1].toLowerCase() : match?.[1]?.toUpperCase();
    const minutes = Number(match?.[2]);
    if (!key || values.has(key) || minutes < 1 || minutes > 60) {
      throw new RangeError('Expected unique PC_SCOUT_FRESHNESS_MINUTES entries such as US=10,@ebay-us=5,*=5 (1–60 minutes)');
    }
    values.set(key, minutes);
  }
  return values;
}

const states = {
  explicit_active: 'verified_active',
  explicit_removal: 'removed',
  explicit_discontinuation: 'removed',
  explicit_unavailability: 'unavailable',
  zero_quantity: 'unavailable',
  elapsed_deadline: 'ended',
  expired_window: 'stale',
  invalid_time: 'unknown',
  cache_possible: 'unknown',
  incomplete_read: 'unknown',
  unmeasured_read: 'unknown',
  conflicting_signals: 'unknown',
  missing_signal: 'unknown',
} as const;

export type LifecycleEvidence = keyof typeof states;
export interface OfferLifecycle {
  state: typeof states[LifecycleEvidence];
  evidence: LifecycleEvidence;
  region: string;
  windowMinutes: number;
  verifiedAtMs: number | null;
}

interface ObservationRead {
  provider?: string;
  startedMs: number;
  observedMs: number;
  finishedMs: number;
  completed: boolean;
  requests: number | null;
  cacheHits: number | null;
  inconsistent: boolean;
}

/** Passing the last UTC day is enough to establish expiry, never an exact closing instant. */
export function validEndDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function endDayPassed(endsOn: string, now = Date.now()): boolean {
  return validEndDay(endsOn) && now >= Date.parse(endsOn) + 86_400_000;
}

type Signals = Pick<Listing, 'quantity' | 'availability' | 'endsAt' | 'endsOn'> & { region?: string };

/** Only the observation's own provider attempt is evidence. Later search misses are irrelevant. */
export function assessLifecycle(
  offer: Signals, read: ObservationRead, asOfMs: number, policy: FreshnessPolicy = new Map(),
): OfferLifecycle {
  const region = /^[A-Z]{2}$/.test(offer.region ?? '') ? offer.region! : '*';
  const specific = read.provider ? policy.get('@' + read.provider.toLowerCase()) : undefined;
  const windowMinutes = specific ?? policy.get(region) ?? policy.get('*') ?? (region === '*' ? 5 : 15);
  const result = (evidence: LifecycleEvidence): OfferLifecycle => ({
    state: states[evidence], evidence, region, windowMinutes,
    verifiedAtMs: evidence === 'explicit_active' ? read.observedMs : null,
  });

  const { startedMs, observedMs, finishedMs } = read;
  if (![startedMs, observedMs, finishedMs, asOfMs].every(t => Number.isSafeInteger(t) && t >= 0) ||
      startedMs > observedMs || observedMs > finishedMs || finishedMs > asOfMs) return result('invalid_time');
  if (offer.endsAt !== undefined) {
    const deadline = Date.parse(offer.endsAt);
    if (!Number.isFinite(deadline)) return result('invalid_time');
    if (deadline <= asOfMs) return result('elapsed_deadline');
  } else if (offer.endsOn !== undefined) {
    if (!validEndDay(offer.endsOn)) return result('invalid_time');
    if (endDayPassed(offer.endsOn, asOfMs)) return result('elapsed_deadline');
  }

  // The response may predate normalization by several pages. Use the earliest possible read.
  if (asOfMs - startedMs >= windowMinutes * 60_000) return result('expired_window');
  if (!read.completed || read.inconsistent) return result('incomplete_read');
  // Cache attribution is per attempt. A mixed run cannot verify any individual row.
  if (read.cacheHits !== null && read.cacheHits > 0) return result('cache_possible');
  if (read.cacheHits !== 0 || read.requests === null || !Number.isSafeInteger(read.requests) || read.requests < 1) return result('unmeasured_read');

  if (offer.quantity !== undefined && (!Number.isSafeInteger(offer.quantity) || offer.quantity < 0)) {
    return result('conflicting_signals');
  }
  if (offer.availability === 'discontinued') return result(offer.quantity ? 'conflicting_signals' : 'explicit_discontinuation');
  if (offer.availability === 'removed') return result(offer.quantity ? 'conflicting_signals' : 'explicit_removal');
  if (offer.availability === 'unavailable') return result('explicit_unavailability');
  if (offer.quantity === 0) return result(offer.availability === 'active' ? 'conflicting_signals' : 'zero_quantity');
  return result(offer.availability === 'active' ? 'explicit_active' : 'missing_signal');
}
