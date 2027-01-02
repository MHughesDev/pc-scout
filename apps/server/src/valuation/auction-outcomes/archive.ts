import { checked, type AuctionEvent } from './event.js';

type ArchiveLot = { id: string; page: string; ended: string; bids: number } &
  ({ openingUsd: number } | { usd: number });

function dayEnd(day: string) {
  const at = Date.parse(day + 'T23:59:59.999Z');
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) throw RangeError('Invalid archive day');
  return at;
}

/** UTC day-end is a conservative replay boundary. Neither a precise bid
 * timestamp nor a source-supplied payment or winner exists in this archive. */
export function archiveEvents(row: ArchiveLot, edition: string, generated: string): AuctionEvent[] {
  const scope = { publisher: 'GovAuctions', sale: row.page, lot: row.id,
    at: dayEnd(row.ended), known: dayEnd(generated), edition };
  const opening = 'openingUsd' in row;
  if (!Number.isSafeInteger(row.bids) || row.bids < 0 || (row.bids === 0) !== opening) throw RangeError('Invalid bid evidence');
  const money = { amount: opening ? row.openingUsd : row.usd, currency: 'USD' };
  return [
    checked({ ...scope, id: 'amount', kind: opening ? 'opening' : 'bid', money }),
    checked({ ...scope, id: 'close', kind: 'closed' }),
  ];
}
