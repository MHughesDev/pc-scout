import { relatedOffers, type ListingGroup, type OfferRelation, type ResultRow } from '@pc-scout/core';
import { formatPrice } from './format.js';
import { visibleRows } from './search-state.js';

/** The server has already limited ranked rows. Expand only sources actually
 * present in the snapshot, without cutting off the last group's members. */
export function offerPage(snapshot: ResultRow[], grouped: boolean, final: boolean) {
  const count = snapshot.reduce((n, row) => n + ('primary' in row ? row.sources.length : 1), 0);
  const rows = visibleRows(snapshot, grouped, count);
  const offers = rows.map(row => 'primary' in row ? row.primary : row);
  const relations = final ? relatedOffers(offers) : new Map<string, OfferRelation>();
  for (const offer of offers) {
    if (offer.groupId && relations.get(offer.id)?.other.groupId === offer.groupId) relations.delete(offer.id);
  }
  return { rows, count, relations };
}

export function groupPrice(group: ListingGroup): string {
  const price = formatPrice(group.bestPrice) + ' ' + group.bestPrice.currency;
  return group.priceBasis === 'with_shipping'
    ? 'Lowest with shipping · ' + price : 'Lowest item only · ' + price + ' · Shipping unknown';
}

export function relationText(relation: OfferRelation): string {
  return relation.kind === 'possible_repost'
    ? 'Possible repost · Matching public seller profile, price, title and GTIN ' + relation.gtin
    : 'Shared product code · GTIN ' + relation.gtin;
}
