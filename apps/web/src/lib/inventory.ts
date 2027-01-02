import type { Condition, LifecycleEvidence, ListingType, OfferTerms, Money, OfferLifecycle, Specs } from '@pc-scout/core';
import { endDayPassed } from '@pc-scout/core';
import { formatPrice, lotLabel } from './format.js';

export interface ObservedOffer {
  offerId: number;
  provider: string;
  externalId: string;
  lifecycle?: OfferLifecycle;
  observationId: number;
  firstSeenMs: number;
  lastSeenMs: number;
  observedMs: number;
  data: OfferTerms & {
    reserveMet?: boolean;
    openingBid?: Money;
    city?: string;
    subdivision?: string;
    sellerType?: string;
    sellerRating?: number;
    flags?: string[];
    title: string;
    url: string;
    kind: 'pc' | 'part';
    condition?: Condition;
    listingType: ListingType;
    price: Money;
    currentBid?: Money;
    buyItNow?: Money;
    bids?: number;
    endsAt?: string;
    country?: string;
    quantity?: number;
    specs: Specs;
    shipping: 'unknown' | 'free' | 'pickup' | 'known';
    shippingCost?: Money;
    delivered?: Money;
  };
}

export interface InventoryPage { items: ObservedOffer[]; next: string | null }
export interface Summary { offers: number; observations: number; runs: number; lastRunMs: number | null }

export function inventoryUrl(filters: URLSearchParams, before?: string, id?: number) {
  const params = new URLSearchParams(filters);
  params.set('limit', '30');
  if (before) params.set('before', before);
  const path = id === undefined ? '/api/inventory' : '/api/inventory/' + id + '/history';
  return path + '?' + params;
}

export async function readInventory<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Could not read saved data (' + response.status + ').');
  return response.json() as Promise<T>;
}

export type PageState = { request: number; page?: InventoryPage; error?: string; loading: boolean };
export type PageAction =
  | { type: 'load'; request: number; append: boolean }
  | { type: 'data'; request: number; page: InventoryPage; history: boolean }
  | { type: 'error'; request: number; error: string };

/** Ignore superseded requests, including completions queued just before cancellation. */
export function pageReducer(state: PageState, action: PageAction): PageState {
  if (action.type === 'load') {
    return { request: action.request, loading: true, page: action.append ? state.page : undefined };
  }
  if (action.request !== state.request) return state;
  if (action.type === 'error') return { ...state, loading: false, error: action.error };
  const items = new Map<number, ObservedOffer>();
  for (const item of [...state.page?.items ?? [], ...action.page.items]) {
    const key = action.history ? item.observationId : item.offerId;
    if (!items.has(key)) items.set(key, item);
  }
  return { request: action.request, loading: false, page: { items: [...items.values()], next: action.page.next } };
}

const evidenceLabels: Record<LifecycleEvidence, string> = {
  explicit_active: 'Source confirmed availability when checked',
  explicit_discontinuation: 'Source explicitly discontinued this listing',
  explicit_removal: 'Source reported removal',
  explicit_unavailability: 'Source reported unavailable',
  zero_quantity: 'Unavailable when checked',
  elapsed_deadline: 'Listed end time passed',
  expired_window: 'Stale observation',
  invalid_time: 'Unknown availability · inconsistent timestamps',
  cache_possible: 'Unknown availability · may be cached',
  incomplete_read: 'Unknown availability · incomplete read',
  unmeasured_read: 'Unknown availability · read freshness unmeasured',
  conflicting_signals: 'Unknown availability · conflicting details',
  missing_signal: 'Unknown availability · no stock signal',
};

export function observedStatus(row: ObservedOffer, now = Date.now()): string {
  // The server assesses the observation against its own clock and collection provenance.
  if (row.lifecycle?.evidence === 'elapsed_deadline') return evidenceLabels.elapsed_deadline;
  if (!row.data.endsAt && row.data.endsOn && endDayPassed(row.data.endsOn, now)) return 'Past end date';
  if (row.data.endsAt && Date.parse(row.data.endsAt) <= now) return 'Past end time';
  if (row.lifecycle) return evidenceLabels[row.lifecycle.evidence];
  if (row.data.quantity === 0) return 'Out of stock when seen';
  return now - row.observedMs >= 86_400_000 ? 'Over a day old' : 'Observed';
}

export function shippingLabel(data: ObservedOffer['data']): string {
  if (data.shipping === 'free') return 'Free shipping';
  if (data.shipping === 'pickup') return 'Pickup only';
  if (data.shipping === 'known' && data.shippingCost) return '+' + formatPrice(data.shippingCost) + ' shipping';
  return 'Shipping unknown';
}

export function priceKind(data: ObservedOffer['data']): string {
  const kind = data.listingType === 'auction'
    ? data.currentBid ? 'Current bid' : data.openingBid ? 'Opening bid' : 'Auction price'
    : { fixed: 'Fixed price', best_offer: 'Best offer', classified: 'Classified', wanted: 'Wanted' }[data.listingType];
  return [lotLabel(data), kind].filter(Boolean).join(' · ');
}

export function observedAt(ms: number): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(ms);
}

/** A bid, a fixed price and a price in another currency are different series. */
export function changeLabel(current: ObservedOffer, previous?: ObservedOffer) {
  if (!previous || current.offerId !== previous.offerId) return;
  const a = current.data, b = previous.data;
  if (lotLabel(a) || lotLabel(b)) return;
  if (a.price.currency !== b.price.currency || a.listingType !== b.listingType ||
      a.condition !== b.condition || priceKind(a) !== priceKind(b)) return;
  const diff = a.price.amount - b.price.amount;
  return diff === 0 ? 'Unchanged' : (diff > 0 ? 'Up ' : 'Down ') + formatPrice({ currency: a.price.currency, amount: Math.abs(diff) });
}
