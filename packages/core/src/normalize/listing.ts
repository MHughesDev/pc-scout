import { offerTerms, publicTerm } from './offer-terms.js';
import { hasActivationMaterial } from './entitlement.js';
import { detectFaults } from '../parse/specs.js';
import { normalizeCharges } from '../rank/quote.js';
import { availabilitySignal } from '../lifecycle.js';
import { parseCondition } from '../taxonomy/condition.js';
import type { Condition } from '../taxonomy/condition.js';
import type { ListingKind, PartCategory, SystemType } from '../taxonomy/categories.js';
import type {
  Image, Listing, OfferTerms, ListingType, Location, Money, ProviderRef, Seller, Shipping, Specs,
} from '../types/listing.js';
import { cleanTitle } from '../parse/text.js';
import { extractPcSpecs, extractPartSpecs } from '../parse/specs.js';
import { addMoney, tryConvert, parsePrice } from './money.js';
import { normalizeImages } from './images.js';
import { normalizeSeller } from './seller.js';

/**
 * What a provider adapter hands in. Everything is optional except the few
 * fields no listing can be useful without, so adapters stay small: give us
 * whatever the source returned and the normalizer fills in the rest.
 */
export interface RawListing extends Omit<OfferTerms, 'lotSizeSource'> {
  externalId: string;
  url: string;
  title: string;
  description?: string;
  images?: Array<string | { url?: string; src?: string; width?: number; height?: number } | null | undefined>;
  price?: Money | number | string | null;
  currency?: string;
  originalPrice?: Money | number | string | null;
  shippingCost?: Money | number | string | null;
  freeShipping?: boolean;
  localPickupOnly?: boolean;
  shipsTo?: string[];
  charges?: Shipping['charges'];
  /** Provider's own condition vocabulary; mapped via conditionMap or text. */
  condition?: string;
  conditionId?: string | number;
  listingType?: ListingType;
  auction?: { bids?: number; reserveMet?: boolean; openingBid?: Money; endsAt?: string; currentBid?: Money | number | string; buyItNow?: Money | number | string };
  quantity?: number;
  availability?: Listing['availability'];
  seller?: Parameters<typeof normalizeSeller>[0];
  location?: Location;
  postedAt?: string | number | Date;
  endsAt?: string | number | Date;
  /** Provider-supplied structured attributes (eBay aspects, JSON-LD props). */
  structured?: Record<string, string | number | boolean | undefined>;
  identifiers?: Listing['identifiers'];
  category?: PartCategory;
  systemType?: SystemType;
  raw?: unknown;
}

export interface NormalizeOptions {
  provider: ProviderRef;
  kind: ListingKind;
  /** Maps the provider's own condition codes onto the canonical ladder. */
  conditionMap?: Record<string, Condition>;
  /** Currency to assume when the provider gives a bare number. */
  defaultCurrency?: string;
  /** Target currency for `priceConverted`. */
  targetCurrency?: string;
  /** Condition used when nothing at all can be determined. */
  fallbackCondition?: Condition;
  keepRaw?: boolean;
}

// The parser accepts manufacturer and brand as synonyms. Preserve their
// separate declarations for the local ledger without changing search DTOs.
type Declarations = { manufacturer?: string; brand?: string };
const declarations = new WeakMap<Specs, Declarations>();
export function labelDeclarations(specs: Specs) { return declarations.get(specs); }

function rememberLabels(specs: Specs, structured: RawListing['structured']) {
  if (!structured) return;
  const pairs = Object.entries(structured);
  if (pairs.length > 256) return;
  function unique(key: string) {
    const matches = pairs.filter(([k])=>k.trim().toLowerCase() === key);
    return matches.length === 1 ? publicTerm(matches[0]![1]) : undefined;
  }
  const brand = unique('brand'), manufacturer = unique('manufacturer');
  if (brand || manufacturer) declarations.set(specs,{brand,manufacturer});
}

function toMoney(
  value: Money | number | string | null | undefined,
  currency: string,
): Money | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'object' && 'amount' in value) {
    return parsePrice(value.amount, value.currency || currency) ?? undefined;
  }
  return parsePrice(value, currency) ?? undefined;
}

function toIso(value: string | number | Date | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  const d = value instanceof Date ? value : new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function resolveCondition(raw: RawListing, opts: NormalizeOptions, title: string): Condition | undefined {
  const key = raw.conditionId !== undefined ? String(raw.conditionId) : undefined;
  const map = opts.conditionMap;
  for (const label of [key, raw.condition, raw.condition?.toLowerCase()]) {
    if (map && label && Object.hasOwn(map, label)) return map[label];
  }
  return parseCondition(raw.condition) ?? parseCondition(title) ?? parseCondition(raw.description) ?? opts.fallbackCondition;
}

/**
 * The single funnel every provider's output passes through. Adapters never
 * construct a `Listing` directly — this is what guarantees that 200 different
 * payload shapes end up genuinely comparable.
 */
export function normalizeListing(raw: RawListing, opts: NormalizeOptions): Listing | null {
  // Ignore an unused raw transport payload, but check anything that can escape.
  if (hasActivationMaterial(opts.keepRaw ? raw : { ...raw, raw: undefined })) return null;
  const title = (raw.title ?? '').trim();
  const externalId = String(raw.externalId ?? '').trim();
  if (!title || !externalId || /^(undefined|null|nan)$/i.test(externalId)) return null;
  try {
    const url = new URL(raw.url);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  } catch { return null; }
  const defaultCurrency = raw.currency ?? opts.defaultCurrency ?? 'USD';
  const listingType = raw.listingType ?? (raw.auction ? 'auction' : 'fixed');
  const currentBid = toMoney(raw.auction?.currentBid, defaultCurrency);
  const buyItNow = toMoney(raw.auction?.buyItNow, defaultCurrency);
  const item = toMoney(raw.price, defaultCurrency);
  const price = listingType === 'auction' ? currentBid ?? item : item ?? buyItNow;
  if (!price || price.amount <= 0) return null;

  const shippingCost = toMoney(raw.shippingCost, price.currency);
  const shipping: Shipping = {
    // An explicit nonzero quote overrides a conflicting "free" hint.
    free: shippingCost ? shippingCost.amount === 0 : raw.freeShipping === true && raw.shippingCost == null,
    cost: shippingCost,
    localPickupOnly: raw.localPickupOnly,
    shipsTo: raw.shipsTo,
    charges: normalizeCharges(raw.charges, price.currency),
  };

  const terms = offerTerms(raw, title, price.currency);
  const evidence = resolveCondition(raw, opts, title) ?? parseCondition(terms.damageNotes) ?? undefined;
  const condition = evidence ?? 'used_good';
  const images: Image[] = normalizeImages(raw.images ?? []);
  const clean = cleanTitle(title);

  const extracted =
    opts.kind === 'pc'
      ? extractPcSpecs({ title, description: raw.description, structured: raw.structured, systemType: raw.systemType })
      : extractPartSpecs({ title, description: raw.description, structured: { ...raw.structured, ...(raw.identifiers?.mpn && !raw.structured?.mpn ? { mpn: raw.identifiers.mpn } : {}) }, category: raw.category });

  const specs = extracted.specs as Specs;
  if (terms.damageNotes && specs.kind === 'pc') {
    specs.faults = [...new Set([...(specs.faults ?? []), ...detectFaults(terms.damageNotes)])];
  }
  if (terms.isLot && !extracted.flags.includes('lot')) extracted.flags.push('lot');
  if (extracted.flags.includes('lot')) terms.isLot = true;
  const originalPrice = toMoney(raw.originalPrice, price.currency);
  const comparable = originalPrice && tryConvert(originalPrice, price.currency);
  const discountPct = listingType !== 'auction' && comparable && comparable.amount > price.amount
    ? Math.round(((comparable.amount - price.amount) / comparable.amount) * 100)
    : undefined;

  let totalPrice: Money | undefined;
  if (!shipping.localPickupOnly) {
    if (shipping.free) totalPrice = price;
    else if (shippingCost && tryConvert(shippingCost, price.currency)) totalPrice = addMoney(price, shippingCost);
  }
  const target = opts.targetCurrency;

  const listing: Listing = {
    ...terms,
    id: `${opts.provider.id}:${externalId}`,
    externalId,
    provider: opts.provider,
    kind: opts.kind,
    url: raw.url,
    title,
    cleanTitle: clean,
    description: raw.description?.slice(0, 2000),
    images,
    price,
    priceConverted: target ? tryConvert(price, target) : undefined,
    originalPrice,
    discountPct,
    shipping,
    totalPrice,
    totalPriceConverted: target && totalPrice ? tryConvert(totalPrice, target) : undefined,
    conditionKnown: evidence !== undefined,
    condition,
    conditionRaw: raw.condition,
    quantity: raw.quantity,
    availability: availabilitySignal(raw.availability),
    listingType,
    auction: listingType === 'auction' && raw.auction
      ? {
          bids: Number.isSafeInteger(raw.auction.bids) && raw.auction.bids! >= 0 ? raw.auction.bids : undefined,
          reserveMet: typeof raw.auction.reserveMet === 'boolean' ? raw.auction.reserveMet : undefined,
          endsAt: toIso(raw.auction.endsAt),
          currentBid,
          openingBid: toMoney(raw.auction.openingBid, price.currency),
          buyItNow,
        }
      : undefined,
    seller: normalizeSeller(raw.seller ?? {}) as Seller,
    location: raw.location,
    postedAt: toIso(raw.postedAt),
    endsAt: toIso(raw.endsAt) ?? toIso(raw.auction?.endsAt),
    fetchedAt: new Date().toISOString(),
    specs,
    category: specs.kind === 'part' ? specs.category : undefined,
    systemType: specs.kind === 'pc' ? specs.systemType : undefined,
    provenance: extracted.provenance,
    flags: extracted.flags,
    score: { relevance: 0, value: 0, trust: 0, composite: 0 },
    identifiers: raw.identifiers,
    raw: opts.keepRaw ? raw.raw : undefined,
  };

  rememberLabels(specs, raw.structured);
  return listing;
}

/** Convenience for adapters: normalize a page of raw items, dropping rejects. */
export function normalizeMany(
  items: RawListing[], opts: NormalizeOptions, onReject?: (row: RawListing, malformed: boolean) => void,
): Listing[] {
  const out: Listing[] = [];
  for (const item of items) {
    let listing: Listing | null;
    try {
      listing = normalizeListing(item, opts);
    } catch {
      // A single malformed item must never take down a provider's whole page.
      onReject?.(item, true);
      continue;
    }
    if (listing) out.push(listing);
    else onReject?.(item, false);
  }
  return out;
}
