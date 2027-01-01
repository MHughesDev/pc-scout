import { endDayPassed } from '@pc-scout/core';
import type { Listing, Money, OfferTerms } from '@pc-scout/core';

export function formatPrice(price: Money): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: price.currency }).format(price.amount);
  } catch {
    return `${price.amount} ${price.currency}`;
  }
}

export function stockLabel(offer: Pick<Listing, 'readWarning' | 'availability'>) {
  if (offer.readWarning === 'cached') return 'Cached result · stock unverified';
  if (offer.readWarning === 'incomplete') return 'Incomplete read · stock unverified';
  if (offer.readWarning === 'unmeasured') return 'Read time unverified';
  return offer.availability === 'active' ? 'Source reported available' : undefined;
}

export function lotLabel(offer: OfferTerms & { flags?: string[] }) {
  if (!offer.isLot && !offer.flags?.includes('lot') && !(offer.lotSize && offer.lotSize > 1)) return '';
  return offer.lotSize ? 'Whole lot of ' + offer.lotSize : 'Whole lot · count unknown';
}

export function offerDetails(offer: OfferTerms & {
  city?: string; subdivision?: string; country?: string; reserveMet?: boolean; listingType?: string;
}) {
  const region = [offer.city, offer.subdivision, offer.country].filter(Boolean).join(', ');
  const premium = [
    offer.buyerPremiumPercent !== undefined && offer.buyerPremiumPercent + '%',
    offer.buyerPremium && formatPrice(offer.buyerPremium),
  ].filter(Boolean).join(' / ');
  return [
    region, offer.pickupTerms || (offer.pickupAvailable && 'Pickup available'),
    premium ? 'Buyer premium ' + premium : offer.listingType === 'auction' && 'Buyer premium unknown',
    offer.reserveMet !== undefined && (offer.reserveMet ? 'Reserve met' : 'Reserve unmet'),
    offer.damageNotes && 'Reported condition · ' + offer.damageNotes,
    offer.warrantyTerms && 'Warranty · ' + offer.warrantyTerms,
  ].filter(Boolean).join(' · ');
}

/** Don't label native amounts USD if exchange data is missing. */
export function priceText(listing: Listing): string {
  const lot = lotLabel(listing);
  const original = (lot ? lot + ' · ' : '') + formatPrice(listing.price);
  const converted = listing.priceConverted;
  return converted && converted.currency !== listing.price.currency
    ? `${original} (≈ ${formatPrice(converted)})` : original;
}

export function shippingText(listing: Listing): string {
  const shipping = listing.shipping;
  if (shipping.localPickupOnly) return 'Pickup only';
  if (shipping.free) return 'Free shipping';
  if (!shipping.cost) return 'Shipping unknown';
  const total = listing.totalPriceConverted ?? listing.totalPrice;
  const cost = `+${formatPrice(shipping.cost)} shipping`;
  return total ? `${cost} · ${formatPrice(total)} with shipping` : cost;
}

export function auctionText(listing: Listing): string {
  if (listing.listingType !== 'auction') {
    return { fixed: 'Fixed price', best_offer: 'Best offer', classified: 'Classified', wanted: 'Wanted' }[listing.listingType];
  }
  const { bids, currentBid, buyItNow, openingBid } = listing.auction ?? {};
  const end = Date.parse(listing.endsAt ?? listing.auction?.endsAt ?? '');
  const deadline = Number.isFinite(end)
    ? `${end > Date.now() ? 'Ends' : 'Ended'} ${new Intl.DateTimeFormat('en-US', {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }).format(end)}`
    : listing.endsOn ? (endDayPassed(listing.endsOn) ? 'Ended ' : 'Closing date ') + listing.endsOn + ' UTC · time unknown'
    : 'End time unknown';
  return [
    'Auction', openingBid && !currentBid && 'Opening bid ' + formatPrice(openingBid),
    currentBid && `Bid ${formatPrice(currentBid)}`,
    bids !== undefined && `${bids} bid${bids === 1 ? '' : 's'}`, deadline,
    buyItNow && `Buy now ${formatPrice(buyItNow)}`,
  ].filter(Boolean).join(' · ');
}

export function safeOutboundUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    if (/\.invalid\.?$/i.test(url.hostname)) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function timeAgo(iso?: string): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
