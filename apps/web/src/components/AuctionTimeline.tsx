import { archiveEvents } from '../../../server/src/valuation/auction-outcomes/archive.js';
import type { AuctionArchiveData, HistoricalLot, OpeningLot } from '../lib/auction-history.js';

export function AuctionTimeline({ archive, lot }: { archive: AuctionArchiveData; lot: HistoricalLot | OpeningLot }) {
  const [record] = archiveEvents(lot, archive.revision, archive.generated);
  if (!record || !('money' in record)) return null;
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: record.money.currency }).format(record.money.amount);
  return <details>
    <summary>Outcome unknown</summary>
    <p>Closed {lot.ended} UTC · {record.kind === 'bid' ? 'Last reported bid' : 'Opening amount'} {amount} for the whole lot.</p>
    <p>As of {archive.generated}, the archive reports {lot.bids} bids. Reserve status, winning amount and payment remain unverified.</p>
    <small>GovAuctions · {lot.id} · edition {archive.revision.slice(0, 8)}</small>
  </details>;
}
