import { validEndDay } from '../lifecycle.js';
import type { OfferTerms } from '../types/listing.js';
import type { RawListing } from './listing.js';
import { parsePrice } from './money.js';

/** Do not carry seller contact details, arbitrary markup or tracking URLs into history. */
export function publicTerm(input: unknown): string | undefined {
  if (typeof input !== 'string' || /[<>@]|https?:|www\.|(?:\d[ .()+-]*){7}/i.test(input)) return;
  const value = input.replace(/\s+/g, ' ').trim();
  return value.length > 0 && value.length <= 240 ? value : undefined;
}

// A seller's stock count, a lot ID, a RAM kit, and a drive layout are not lot sizes.
function titleCount(title: string): number | undefined {
  const counts = new Set<number>();
  for (const match of title.matchAll(/\b(?:lot\s+of|lot\s+de|lote\s+de|lotto\s+di|pallet\s+of)\s+\(?([1-9]\d{0,5})\)?\b(?![.,]\d|\s*(?:[x×]\s*\d|[gt]b\b|[-–]\s*\d))/gi)) {
    counts.add(Number(match[1]));
  }
  for (const match of title.matchAll(/\b([1-9]\d{0,5})\s*(?:[- ](?:unit|pc|piece)\s+lot|[x×]\s*(?:desktops|laptops|computers|pcs|servers|monitors|units|gpus|drives))\b/gi)) {
    counts.add(Number(match[1]));
  }
  if (counts.size === 1) return [...counts][0];
}

export function offerTerms(raw: RawListing, title: string, currency: string): OfferTerms {
  const size = Number.isSafeInteger(raw.lotSize) && raw.lotSize! > 0 ? raw.lotSize : undefined;
  const fromTitle = titleCount(title);
  const lotSize = size ?? fromTitle;
  const isLot = raw.isLot === true || (lotSize ?? 0) > 1 ||
    /\b(?:lot of|lot de|lote de|lotto di|joblot|pallets?|mixed lot|bulk lot|sold as (?:one|a) lot|entire lot|konvolut)\b/i.test(title);
  const premium = raw.buyerPremium;
  const rate = raw.buyerPremiumPercent;
  return {
    isLot: isLot || undefined, lotSize,
    lotSizeSource: size ? 'structured' : fromTitle ? 'title' : undefined,
    buyerPremium: premium && premium.currency === currency && typeof premium.amount === 'number'
      ? parsePrice(premium.amount, currency) ?? undefined : undefined,
    buyerPremiumPercent: typeof rate === 'number' && rate >= 0 && rate <= 100 ? rate : undefined,
    pickupAvailable: raw.localPickupOnly === true || raw.pickupAvailable === true || undefined,
    pickupTerms: publicTerm(raw.pickupTerms),
    warrantyTerms: publicTerm(raw.warrantyTerms),
    damageNotes: publicTerm(raw.damageNotes),
    endsOn: validEndDay(raw.endsOn) ? raw.endsOn : undefined,
  };
}
