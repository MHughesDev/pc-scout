// Deliberately distinct from Listing. A historic lot bid is not an offer
// that can be bought, a verified sale or a single-unit valuation input.
interface Lot {
  id: string;
  page: string;
  title: string;
  group: string;
  state: string;
  ended: string;
  city?: string;
  condition?: string;
  bids: number;
}

export interface HistoricalLot extends Lot { usd: number }
export interface OpeningLot extends Lot { openingUsd: number }

export interface AuctionArchiveData {
  generated: string;
  revision: string;
  sourceRows: number;
  lots: HistoricalLot[];
  openings: OpeningLot[];
}

export interface BidFilters {
  evidence: 'bid' | 'opening';
  query: string;
  state: string;
  group: string;
  maximum: string;
  order: 'recent' | 'ascending' | 'descending';
}

export const defaultBidFilters: BidFilters = { evidence: 'bid', query: '', state: '', group: '', maximum: '', order: 'recent' };

export function lotUrl(page: string) {
  return /^[1-9]\d{0,11}$/.test(page) ? 'https://www.gsaauctions.gov/auctions/preview/' + page : undefined;
}

export function sourceUrl(revision: string) {
  return /^[a-f0-9]{40}$/.test(revision)
    ? 'https://github.com/benswork-space/us-government-surplus-dataset/tree/' + revision : undefined;
}

export function lotAmount(row: HistoricalLot | OpeningLot) {
  return 'openingUsd' in row ? row.openingUsd : row.usd;
}

export function matchingLots(lots: readonly (HistoricalLot | OpeningLot)[], filters: BidFilters) {
  const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const ceiling = filters.maximum === '' ? Infinity : Number(filters.maximum);
  const found = lots.filter(row => {
    if (filters.group && row.group !== filters.group || filters.state && row.state !== filters.state) return false;
    if (('openingUsd' in row) !== (filters.evidence === 'opening') || !(lotAmount(row) <= ceiling)) return false;
    const text = [row.title, row.id, row.page, row.city].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  // The archive arrives in newest-first order. Keep that tie break on equal amounts.
  if (filters.order === 'ascending') found.sort((a, b) => lotAmount(a) - lotAmount(b));
  if (filters.order === 'descending') found.sort((a, b) => lotAmount(b) - lotAmount(a));
  return found;
}
