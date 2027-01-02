import { deliveredCost } from '../cost.js';

export type Lot = { publisher: string; sale: string; lot: string };
type Money = { amount: number; currency: string };
type Action =
  | { kind: 'opening' | 'bid' | 'winning_amount'; money: Money }
  | { kind: 'deadline' | 'extension'; deadline: number }
  | { kind: 'reserve_met' | 'reserve_unmet' | 'closed' | 'no_bids' | 'withdrawn' | 'cancelled' | 'relisted' }
  | { kind: 'settlement'; observationId: number };

export type AuctionEvent = Lot & Action & {
  edition: string; id: string; at: number; known: number;
  replaces?: { edition: string; id: string };
};
export function timestamp(at: number) {
  return Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000;
}
function token(value: unknown) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
}
export function lotKey(lot: Lot) {
  return JSON.stringify([lot.publisher, lot.sale, lot.lot]);
}
export function checked(event: AuctionEvent) {
  if (!event || ![event.publisher, event.sale, event.lot, event.edition, event.id].every(token) ||
      !timestamp(event.at) || !timestamp(event.known) || event.known < event.at ||
      (event.replaces !== undefined && (!token(event.replaces?.edition) || !token(event.replaces?.id)))) {
    throw RangeError('Invalid auction event scope or date');
  }
  switch (event.kind) {
    case 'opening': case 'bid': case 'winning_amount': {
      const { amount, currency } = event.money;
      const cost = deliveredCost(amount, currency, { quantity: 1, destination: 'lot',
        shipping: null, tax: null, fees: null, duty: null }, currency, event.at, null, 0);
      if (cost.itemMinor === null) throw RangeError('Invalid whole-lot price');
      break;
    }
    case 'extension': case 'deadline':
      if (!timestamp(event.deadline) || event.deadline <= event.at) throw RangeError('Invalid deadline');
      break;
    case 'settlement':
      if (!Number.isSafeInteger(event.observationId) || event.observationId <= 0) throw RangeError('Missing observation');
      break;
    case 'reserve_met': case 'reserve_unmet': case 'closed': case 'no_bids':
    case 'withdrawn': case 'cancelled': case 'relisted': break;
    default: throw RangeError('Unknown auction event');
  }
  return event;
}
