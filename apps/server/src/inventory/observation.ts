import { labelDeclarations, availabilitySignal, publicTerm, structuredSupply, hasActivationMaterial } from '@pc-scout/core';
import type { Listing, Money } from '@pc-scout/core';

import { declaredLabel, destinations } from './makers/declarations.js';

function amount(value?: Money): Money | undefined {
  if (!value || !Number.isFinite(value.amount) || value.amount < 0 || !/^[A-Z]{3}$/.test(value.currency)) return;
  return { amount: value.amount, currency: value.currency };
}

function offerUrl(input: string): string | undefined {
  try {
    const url = new URL(input);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        !host.includes('.') || /(^|\.)(invalid|example|localhost|test|local)$/.test(host) ||
        /(^|\.)example\.(com|org|net)$/.test(host)) return;
    url.hash = '';
    // Keep only public item selectors. Never persist tracking strings or signed URLs.
    for (const key of [...url.searchParams.keys()]) {
      const values = url.searchParams.getAll(key);
      if (values.length === 1 && (
        (host === 'www.temu.com' || host === 'temu.com') && key === 'goods_id' && /^\d{1,32}$/.test(values[0]!) ||
        key === 'p' && /^\d{1,20}$/.test(values[0]!) ||
        /^(?:attribute_(?:pa_)?)?(?:size|capacity|memory|color|colour|speed|storage|model|format|style)$/i.test(key)
          && /^[\p{L}\p{N} ._+-]{1,80}$/u.test(values[0]!)
      )) continue;
      if (key === 'auc' && /(^|\.)publicsurplus\.com$/.test(host) && /^\d+$/.test(url.searchParams.get(key) ?? '')) continue;
      if (!/^(id|item|itemid|sku|pid|product_id|variant|var|color|size)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href.length > 2048 ? undefined : url.href;
  } catch {
    return;
  }
}

export function observation(l: Listing) {
  // Some file adapters can pass a normalized listing directly to the ledger.
  if (hasActivationMaterial({ ...l, raw: undefined, images: undefined, description: undefined })) return;
  const url = offerUrl(l.url);
  if (!l.fetchedAt || l.readWarning === 'cached') return;
  const observedMs = Date.parse(l.fetchedAt);
  const price = amount(l.price);
  if (!url || !price || !Number.isFinite(observedMs) || !l.title.trim() || !l.externalId.trim() ||
      l.externalId.length > 512 || /^(null|undefined)$/i.test(l.externalId)) return;

  const declarations = labelDeclarations(l.specs);
  const cost = amount(l.shipping.cost);
  const pickup = l.shipping.localPickupOnly === true;
  const shipping = pickup ? 'pickup' : l.shipping.free ? 'free' : cost ? 'known' : 'unknown';
  const delivered = shipping === 'free' ? price :
    shipping === 'known' && cost?.currency === price.currency ? amount(l.totalPrice) : undefined;
  // This is deliberately an allowlist. Keep original currencies, never the in-session score,
  // arbitrary raw payload, description, seller contact, or a mutable converted estimate.
  return {
    observedMs,
    snapshot: {
      title: l.title.slice(0, 500), url, kind: l.kind, category: l.category, systemType: l.systemType,
      condition: ('conditionKnown' in l && l.conditionKnown === false) ? undefined : l.condition,
      listingType: l.listingType, quantity: l.quantity,
      availability: availabilitySignal(l.availability),
      isLot: l.isLot || l.flags.includes('lot') || undefined, lotSize: l.lotSize, lotSizeSource: l.lotSizeSource,
      buyerPremium: amount(l.buyerPremium), buyerPremiumPercent: l.buyerPremiumPercent,
      openingBid: amount(l.auction?.openingBid), reserveMet: l.auction?.reserveMet, endsOn: l.endsOn,
      pickupAvailable: l.pickupAvailable, pickupTerms: publicTerm(l.pickupTerms),
      damageNotes: publicTerm(l.damageNotes), warrantyTerms: publicTerm(l.warrantyTerms),
      city: publicTerm(l.location?.city), subdivision: publicTerm(l.location?.region),
      price, originalPrice: amount(l.originalPrice), shipping, shippingCost: shipping === 'known' ? cost : undefined,
      delivered, bids: l.auction?.bids, currentBid: amount(l.auction?.currentBid),
      buyItNow: amount(l.auction?.buyItNow), endsAt: l.endsAt ?? l.auction?.endsAt,
      postedAt: l.postedAt, country: l.location?.country, region: l.provider.region,
      manufacturer: declaredLabel(declarations?.manufacturer), brand: declaredLabel(declarations?.brand),
      destinations: pickup ? undefined : destinations(l.shipping.shipsTo),
      sellerType: l.seller.type, sellerRating: l.seller.rating, feedbackCount: l.seller.ratingCount,
      supply: l.specs.kind === 'part' ? structuredSupply(l.specs) : undefined,
      identifiers: l.identifiers, flags: l.flags, specs: l.specs, provenance: l.provenance,
    },
  };
}
