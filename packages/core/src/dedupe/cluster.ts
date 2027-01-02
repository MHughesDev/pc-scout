import type { Listing, ListingGroup } from '../types/listing.js';
import { variantEvidence } from './variant.js';
import { canonicalGtin } from './gtin.js';

// Keep selectors, including fragments, tags, ref codes and repeated keys.
// A parameter *starting* with "ref" or "src" may select a merchant variant.
const TRACKING = /^(?:utm_(?:source|medium|campaign|content|term|id)|fbclid|gclid|msclkid|affid|campid|toolid|mkevt|mkcid|mkrid|_trksid)$/i;

function destination(url: string): URL | undefined {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return;
    for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
    u.searchParams.sort();
    return u;
  } catch {
    return;
  }
}

export function canonicalUrl(url: string): string {
  return destination(url)?.href ?? url;
}

function specific(u: URL): boolean {
  return !/^\/(?:(?:search|products?|shop|catalog|collections?)\/?)?$/i.test(u.pathname)
    || [...u.searchParams].some(([k, v]) => /^(?:id|sku|pid|item|product_id|variant)$/i.test(k) && v.trim());
}

/** Stable object keys avoid depending on field insertion order. Array order
 * remains significant. Missing variant information is never a wildcard. */
function key(fields: unknown[]): string {
  return JSON.stringify(fields, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

function evidence(l: Listing) {
  const url = destination(l.url);
  const title = l.title.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!title || !url || !specific(url) || variantEvidence(l).veto) return;
  const ids = l.identifiers;
  const codes = [ids?.gtin, ids?.upc, ids?.ean].filter(v => v !== undefined)
    .map(v => typeof v === 'string' ? canonicalGtin(v) : undefined);
  if (codes.some(c => !c || c !== codes[0])) return;
  const gtin = codes[0];
  const product = key([l.kind, l.category, l.systemType, title, l.specs, [...l.flags].sort(), gtin, ids?.mpn, ids?.asin, ids?.sku,
    url.search, url.hash]);
  const seller = l.seller.name?.trim();
  const profile = l.seller.url ? destination(l.seller.url) : undefined;
  const shipping = l.shipping;
  const cost = shipping.cost;
  const eligible = seller && !/^(?:unknown|n\/a|anonymous)$/i.test(seller)
    && (!l.seller.url || profile) && l.conditionKnown !== false && l.listingType === 'fixed'
    && Number.isFinite(l.price.amount) && l.price.amount > 0
    && !!l.totalPrice === (shipping.free || !!cost)
    && (!l.totalPrice || (l.totalPrice.currency === l.price.currency &&
      Number.isFinite(l.totalPrice.amount) && l.totalPrice.amount >= l.price.amount))
    && !shipping.localPickupOnly && (!cost || (cost.currency === l.price.currency &&
      Number.isFinite(cost.amount) && cost.amount >= 0 && (cost.amount === 0) === shipping.free));
  const offer = eligible ? key([product, seller, l.seller.type, profile?.href, l.provider.region, l.location,
    l.condition, l.conditionRaw, l.endsAt, l.endsOn, l.quantity, l.buyerPremium, l.buyerPremiumPercent, l.pickupAvailable,
    l.pickupTerms, l.warrantyTerms, l.damageNotes, l.price.currency,
    shipping.free ? 'free' : cost ?? 'unknown', shipping.shipsTo, shipping.etaDays, shipping.charges]) : undefined;
  return { url: url.href, gtin, product, offer, profile };
}

function append<T>(map: Map<string, T[]>, id: string, value: T) {
  const items = map.get(id);
  if (items) items.push(value);
  else map.set(id, [value]);
}

/** Only exact offer blocks may collapse. Do not pick an arbitrary pairing
 * when a provider exposes multiple different offer IDs for the same page. */
export function dedupeListings(listings: Listing[]): { groups: ListingGroup[]; singletons: Listing[] } {
  const seen = new Map<string, Listing>();
  const candidates = new Map<string, Listing[]>();
  for (const l of listings) {
    if (seen.has(l.id)) continue;
    seen.set(l.id, l);
    delete l.groupId;
    const e = evidence(l);
    if (e?.offer) append(candidates, key([e.url, e.offer]), l);
  }

  const groups: ListingGroup[] = [];
  for (const sources of candidates.values()) {
    if (sources.length < 2) continue;
    const providerIds = sources.map(l => l.provider.id);
    if (new Set(providerIds).size !== sources.length) continue;
    const primary = sources[0]!;
    const id = 'grp:' + sources.reduce((min, l) => l.id < min ? l.id : min, primary.id);
    let bestPrice = primary.totalPrice ?? primary.price;
    let max = bestPrice.amount;
    for (const source of sources) {
      source.groupId = id;
      const price = source.totalPrice ?? source.price;
      if (price.amount < bestPrice.amount) bestPrice = price;
      max = Math.max(max, price.amount);
    }
    groups.push({
      id, primary, sources, providerIds, bestPrice,
      priceBasis: primary.totalPrice ? 'with_shipping' : 'item',
      priceSpreadPct: Math.round((max - bestPrice.amount) / bestPrice.amount * 100),
      match: { kind: 'same_listing', sellerLabel: primary.seller.name!.trim(), gtin: evidence(primary)?.gtin },
    });
  }
  return { groups, singletons: [...seen.values()].filter(l => !l.groupId) };
}

export interface OfferRelation {
  kind: 'same_product' | 'possible_repost';
  gtin: string;
  other: Listing;
}

/** Advisory links over the visible results only. Retain one direct peer per
 * offer, never traverse links or merge rows on a seller name or similar title. */
export function relatedOffers(listings: Listing[]): Map<string, OfferRelation> {
  const related = new Map<string, OfferRelation>();
  const products = new Map<string, Listing[]>();
  const reposts = new Map<string, Listing[]>();
  const codes = new Map<string, string>();
  for (const l of listings) {
    if (codes.has(l.id)) continue;
    const e = evidence(l);
    if (!e?.gtin) continue;
    codes.set(l.id, e.gtin);
    append(products, e.product, l);
    if (e.offer && e.profile && specific(e.profile)) append(reposts, key([e.offer, l.price.amount]), l);
  }
  for (const peers of products.values()) {
    if (peers.length < 2) continue;
    for (const l of peers) {
      const other = peers[0] === l ? peers[1]! : peers[0]!;
      related.set(l.id, { kind: 'same_product', gtin: codes.get(l.id)!, other });
    }
  }
  for (const peers of reposts.values()) {
    // A shared public profile is corroboration, never proof of account ownership.
    if (peers.length !== 2) continue;
    const [a, b] = peers;
    if (!a || !b || a.provider.id === b.provider.id || canonicalUrl(a.url) === canonicalUrl(b.url)) continue;
    related.set(a.id, { kind: 'possible_repost', gtin: codes.get(a.id)!, other: b });
    related.set(b.id, { kind: 'possible_repost', gtin: codes.get(b.id)!, other: a });
  }
  return related;
}

/** Direct links on one page only. Do not mutate source rows, enumerate all
 * pairs in a large block, or expose seller labels and profile URLs. */
export function inspectOfferLinks(observations: readonly Listing[]) {
  if (observations.length > 10_000) throw new RangeError('Offer page too large');
  const unique = new Map<string, Listing>();
  const events = new Set<string>(), revised = new Set<string>();
  let duplicateObservations = 0;
  for (const l of observations) {
    const event = key([l.id, l.fetchedAt, l.url, l.title, l.identifiers, l.specs, l.seller, l.condition,
      l.price, l.shipping, l.listingType, l.quantity, l.flags, l.lotSize, l.isLot, l.availability, l.auction,
      l.endsAt, l.endsOn, l.buyerPremium, l.buyerPremiumPercent, l.location, l.provider, l.conditionKnown,
      l.conditionRaw, l.pickupTerms, l.pickupAvailable, l.warrantyTerms, l.damageNotes]);
    if (events.has(event)) { duplicateObservations++; continue; }
    events.add(event);
    if (unique.has(l.id)) revised.add(l.id);
    else unique.set(l.id, { ...l });
  }
  const page = [...unique.values()].filter(l => !revised.has(l.id)).sort((a, b) => a.id < b.id ? -1 : 1);
  const groups = dedupeListings(page).groups;
  const mirrors = groups.map(g => ({ reason: 'matching_seller_url_terms' as const, ids: g.sources.map(s => s.id) }));
  const links = new Map<string, { reason: 'matching_product' | 'shared_profile_and_terms'; ids: string[] }>();
  // Compare one representative per exact group so a duplicate feed cannot
  // manufacture or hide a second seller. No transitive closure is inferred.
  const representatives = new Set(groups.map(g => g.primary.id));
  for (const [id, edge] of relatedOffers(page.filter(l => !l.groupId || representatives.has(l.id)))) {
    const ids = [id, edge.other.id].sort();
    const reason = edge.kind === 'possible_repost' ? 'shared_profile_and_terms' : 'matching_product';
    links.set(key(ids), { ids, reason });
  }
  return {
    observations: observations.length, uniqueOffers: unique.size, duplicateObservations,
    heldRevisions: [...revised].sort(), mirrors,
    productLinks: [...links.values()].filter(link => link.reason === 'matching_product'),
    possibleReposts: [...links.values()].filter(link => link.reason === 'shared_profile_and_terms'),
  };
}
