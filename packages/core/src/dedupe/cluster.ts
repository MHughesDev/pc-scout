import type { Listing, ListingGroup, Money } from '../types/listing.js';
import { jaccard, shingles } from '../parse/text.js';
import { tryConvert } from '../normalize/money.js';

/** Strips affiliate/tracking params so identical PDPs compare equal. */
const TRACKING_PARAMS = /^(utm_|ref|refid|tag|aff|affid|campid|toolid|mkevt|mkcid|mkrid|_trk|clickid|fbclid|gclid|src|spm|scm)/i;

export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url);
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (!TRACKING_PARAMS.test(k)) keep.append(k, v);
    keep.sort();
    u.search = keep.toString();
    u.hash = '';
    return `${u.origin}${u.pathname}${u.search}`.replace(/\/$/, '');
  } catch {
    return url;
  }
}

/**
 * Require variant agreement before grouping even when two providers link
 * to the same product page. Never erase a separate seller, auction, lot or
 * layout because the product has the same MPN.
 */
function offerKey(l: Listing): string {
  const s = l.specs;
  const m = s.memory;
  const storage = s.kind === 'part' ? [s.storage?.capacityGB, s.storage?.media]
    : s.storage?.map((d) => [d.capacityGB, d.media]);
  const product = s.kind === 'part' ? [s.category, s.mpn?.toLowerCase(), s.model, s.quantity]
    : [s.systemType, s.modelLine, s.faults];
  const ids = l.identifiers;
  return JSON.stringify([
    l.kind, product, s.brand, l.conditionKnown === false ? 'unknown' : l.condition,
    l.listingType, l.endsAt, l.seller.name?.trim().toLowerCase(), l.location?.country, l.location?.postalCode,
    l.flags.filter((f) => f === 'lot' || f === 'bundle' || f === 'parts_only').sort(),
    ids?.mpn?.toLowerCase(), ids?.gtin, ids?.ean, ids?.asin, ids?.upc,
    s.cpu?.model, s.gpu?.modelId, s.gpu?.vramGB,
    m?.type, m?.totalGB, m?.modules, m?.moduleGB, m?.formFactor, m?.speedMTs, m?.cas, m?.ecc, m?.registered,
    storage, l.shipping.localPickupOnly === true, l.totalPrice !== undefined,
  ]);
}

function priceUsd(l: Listing): number | undefined {
  return tryConvert(l.totalPrice ?? l.price, 'USD')?.amount;
}

function possibleRepost(a: Listing, b: Listing): boolean {
  // One candidate per cluster. Compare to the primary directly so a chain
  // of partial matches cannot bridge two different items.
  if (!a.seller.name?.trim() || a.provider.id === b.provider.id || a.listingType !== 'fixed') return false;
  const x = priceUsd(a), y = priceUsd(b);
  if (!x || !y || Math.min(x, y) / Math.max(x, y) < 0.93) return false;
  const left = shingles(a.cleanTitle), right = shingles(b.cleanTitle);
  return Math.min(left.size, right.size) >= 16 && jaccard(left, right) >= 0.9;
}

export function dedupeListings(listings: Listing[]): { groups: ListingGroup[]; singletons: Listing[] } {
  const seen = new Set<string>();
  const byUrl = new Map<string, Listing[]>();
  const bySeller = new Map<string, Listing[][]>();
  const clusters: Listing[][] = [];
  for (const l of listings) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    delete l.groupId;
    const amount = priceUsd(l);
    if (!amount || amount <= 0) { clusters.push([l]); continue; }
    const key = offerKey(l);
    const urlKey = JSON.stringify([key, canonicalUrl(l.url)]);
    let members = byUrl.get(urlKey);
    if (!members && l.seller.name?.trim()) {
      const candidates = bySeller.get(key) ?? [];
      members = candidates.find((candidate) => possibleRepost(candidate[0]!, l));
      if (!members) {
        members = [];
        candidates.push(members);
        bySeller.set(key, candidates);
      }
    }
    members ??= [];
    if (!members.length) clusters.push(members);
    byUrl.set(urlKey, members);
    members.push(l);
  }

  const groups: ListingGroup[] = [];
  const singletons: Listing[] = [];
  for (const members of clusters) {
    const primary = members[0]!; // preserve the caller's chosen sort order
    if (members.length === 1) { singletons.push(primary); continue; }
    let cheapest = primary;
    let min = priceUsd(primary)!;
    let max = min;
    const groupId = 'grp:' + primary.id;
    for (const member of members) {
      member.groupId = groupId;
      const price = priceUsd(member)!;
      if (price < min) { min = price; cheapest = member; }
      max = Math.max(max, price);
    }
    groups.push({
      id: groupId,
      primary,
      sources: members,
      bestPrice: cheapest.totalPrice ?? cheapest.price,
      priceSpreadPct: Math.round(((max - min) / min) * 100),
      providerIds: [...new Set(members.map((l) => l.provider.id))],
    });
  }
  return { groups, singletons };
}
