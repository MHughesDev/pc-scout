import { parseCondition } from '../taxonomy/condition.js';
import type { Condition } from '../taxonomy/condition.js';
import type { ListingKind, PartCategory, SystemType } from '../taxonomy/categories.js';
import type {
  Image, Listing, ListingType, Location, Money, ProviderRef, Seller, Shipping, Specs,
} from '../types/listing.js';
import { cleanTitle } from '../parse/text.js';
import { extractPcSpecs, extractPartSpecs } from '../parse/specs.js';
import { addMoney, convert, parsePrice } from './money.js';
import { normalizeImages } from './images.js';
import { normalizeSeller } from './seller.js';

/**
 * What a provider adapter hands in. Everything is optional except the few
 * fields no listing can be useful without, so adapters stay small: give us
 * whatever the source returned and the normalizer fills in the rest.
 */
export interface RawListing {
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
  /** Provider's own condition vocabulary; mapped via conditionMap or text. */
  condition?: string;
  conditionId?: string | number;
  listingType?: ListingType;
  auction?: { bids?: number; endsAt?: string; currentBid?: Money | number | string; buyItNow?: Money | number | string };
  quantity?: number;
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

function toMoney(
  value: Money | number | string | null | undefined,
  currency: string,
): Money | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'object' && 'amount' in value) {
    return Number.isFinite(value.amount) ? { amount: value.amount, currency: value.currency || currency } : undefined;
  }
  return parsePrice(value, currency) ?? undefined;
}

function toIso(value: string | number | Date | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  const d = value instanceof Date ? value : new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function resolveCondition(raw: RawListing, opts: NormalizeOptions, title: string): Condition {
  const key = raw.conditionId !== undefined ? String(raw.conditionId) : undefined;
  if (key && opts.conditionMap?.[key]) return opts.conditionMap[key]!;
  if (raw.condition && opts.conditionMap?.[raw.condition]) return opts.conditionMap[raw.condition]!;
  if (raw.condition && opts.conditionMap?.[raw.condition.toLowerCase()]) return opts.conditionMap[raw.condition.toLowerCase()]!;
  return parseCondition(raw.condition) ?? parseCondition(title) ?? parseCondition(raw.description) ?? opts.fallbackCondition ?? 'used_good';
}

/**
 * The single funnel every provider's output passes through. Adapters never
 * construct a `Listing` directly — this is what guarantees that 200 different
 * payload shapes end up genuinely comparable.
 */
export function normalizeListing(raw: RawListing, opts: NormalizeOptions): Listing | null {
  const title = (raw.title ?? '').trim();
  if (!title || !raw.url || !raw.externalId) return null;

  const defaultCurrency = raw.currency ?? opts.defaultCurrency ?? 'USD';
  const price =
    toMoney(raw.price, defaultCurrency) ??
    toMoney(raw.auction?.currentBid, defaultCurrency) ??
    toMoney(raw.auction?.buyItNow, defaultCurrency);
  if (!price || !Number.isFinite(price.amount) || price.amount < 0) return null;

  const shippingCost = toMoney(raw.shippingCost, defaultCurrency);
  const shipping: Shipping = {
    free: raw.freeShipping ?? (shippingCost?.amount === 0),
    cost: shippingCost,
    localPickupOnly: raw.localPickupOnly,
    shipsTo: raw.shipsTo,
  };

  const condition = resolveCondition(raw, opts, title);
  const images: Image[] = normalizeImages(raw.images ?? []);
  const clean = cleanTitle(title);

  const extracted =
    opts.kind === 'pc'
      ? extractPcSpecs({ title, description: raw.description, structured: raw.structured, systemType: raw.systemType })
      : extractPartSpecs({ title, description: raw.description, structured: raw.structured, category: raw.category });

  const specs = extracted.specs as Specs;
  const originalPrice = toMoney(raw.originalPrice, defaultCurrency);
  const discountPct =
    originalPrice && originalPrice.amount > price.amount
      ? Math.round(((originalPrice.amount - price.amount) / originalPrice.amount) * 100)
      : undefined;

  const totalPrice = shipping.free || !shipping.cost ? price : addMoney(price, shipping.cost);
  const target = opts.targetCurrency;

  const listing: Listing = {
    id: `${opts.provider.id}:${raw.externalId}`,
    externalId: String(raw.externalId),
    provider: opts.provider,
    kind: opts.kind,
    url: raw.url,
    title,
    cleanTitle: clean,
    description: raw.description?.slice(0, 2000),
    images,
    price,
    priceConverted: target ? convert(price, target) : undefined,
    originalPrice,
    discountPct,
    shipping,
    totalPrice,
    condition,
    conditionRaw: raw.condition,
    quantity: raw.quantity,
    listingType: raw.listingType ?? (raw.auction ? 'auction' : 'fixed'),
    auction: raw.auction
      ? {
          bids: raw.auction.bids,
          endsAt: toIso(raw.auction.endsAt),
          currentBid: toMoney(raw.auction.currentBid, defaultCurrency),
          buyItNow: toMoney(raw.auction.buyItNow, defaultCurrency),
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

  return listing;
}

/** Convenience for adapters: normalize a page of raw items, dropping rejects. */
export function normalizeMany(items: RawListing[], opts: NormalizeOptions): Listing[] {
  const out: Listing[] = [];
  for (const item of items) {
    try {
      const listing = normalizeListing(item, opts);
      if (listing) out.push(listing);
    } catch {
      // A single malformed item must never take down a provider's whole page.
    }
  }
  return out;
}
