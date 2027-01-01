import type { Listing, Money } from '@pc-scout/core';

export function formatPrice(price: Money): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: price.currency }).format(price.amount);
  } catch {
    return `${price.amount} ${price.currency}`;
  }
}

/** Don't label native amounts USD if exchange data is missing. */
export function priceText(listing: Listing): string {
  const original = formatPrice(listing.price);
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
  const { bids, currentBid, buyItNow } = listing.auction ?? {};
  const end = Date.parse(listing.endsAt ?? listing.auction?.endsAt ?? '');
  const deadline = Number.isFinite(end)
    ? `${end > Date.now() ? 'Ends' : 'Ended'} ${new Intl.DateTimeFormat('en-US', {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }).format(end)}`
    : 'End time unknown';
  return [
    'Auction', currentBid && `Bid ${formatPrice(currentBid)}`,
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
