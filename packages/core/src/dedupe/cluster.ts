import type { Listing, ListingGroup, Money } from '../types/listing.js';
import { jaccard, shingles, matchTokens } from '../parse/text.js';
import { convert } from '../normalize/money.js';

/** Strips affiliate/tracking params so identical PDPs compare equal. */
const TRACKING_PARAMS = /^(utm_|ref|refid|tag|aff|affid|campid|toolid|mkevt|mkcid|mkrid|_trk|clickid|fbclid|gclid|src|spm|scm)/i;

export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url);
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (!TRACKING_PARAMS.test(k)) keep.set(k, v);
    u.search = keep.toString();
    u.hash = '';
    return `${u.origin}${u.pathname}${u.search}`.replace(/\/$/, '');
  } catch {
    return url;
  }
}

function priceBucket(l: Listing): number {
  const usd = convert(l.totalPrice ?? l.price, 'USD').amount;
  return Math.round(usd / (usd * 0.07 + 1));
}

function blockingKey(l: Listing): string {
  const specTokens: string[] = [];
  if (l.kind === 'pc') {
    const s = l.specs.kind === 'pc' ? l.specs : undefined;
    if (s?.cpu?.model) specTokens.push(s.cpu.model.toLowerCase());
    if (s?.gpu?.model) specTokens.push(s.gpu.model.toLowerCase());
  } else {
    const s = l.specs.kind === 'part' ? l.specs : undefined;
    if (s?.mpn) specTokens.push(s.mpn.toLowerCase());
    if (s?.cpu?.model) specTokens.push(s.cpu.model.toLowerCase());
    if (s?.gpu?.model) specTokens.push(s.gpu.model.toLowerCase());
  }
  return `${l.kind}:${specTokens.join(',')}:${priceBucket(l)}`;
}

function identifierMatch(a: Listing, b: Listing): boolean {
  const ai = a.identifiers, bi = b.identifiers;
  if (!ai || !bi) return false;
  return Boolean(
    (ai.mpn && bi.mpn && ai.mpn.toLowerCase() === bi.mpn.toLowerCase()) ||
    (ai.upc && bi.upc && ai.upc === bi.upc) ||
    (ai.ean && bi.ean && ai.ean === bi.ean) ||
    (ai.gtin && bi.gtin && ai.gtin === bi.gtin) ||
    (ai.asin && bi.asin && ai.asin === bi.asin),
  );
}

const SIMILARITY_THRESHOLD = 0.62;

function similar(a: Listing, b: Listing): boolean {
  if (canonicalUrl(a.url) === canonicalUrl(b.url)) return true;
  if (identifierMatch(a, b)) return true;
  const titleSim = jaccard(shingles(a.cleanTitle), shingles(b.cleanTitle));
  if (titleSim < SIMILARITY_THRESHOLD) return false;
  // Spec agreement gate: two listings with clashing GPU/CPU models never merge
  // no matter how similar the titles read (common with "3060 vs 3060 Ti" ads).
  if (a.kind === 'pc' && a.specs.kind === 'pc' && b.specs.kind === 'pc') {
    if (a.specs.gpu?.modelId && b.specs.gpu?.modelId && a.specs.gpu.modelId !== b.specs.gpu.modelId) return false;
    if (a.specs.cpu?.model && b.specs.cpu?.model && a.specs.cpu.model !== b.specs.cpu.model) return false;
  }
  const priceA = convert(a.totalPrice ?? a.price, 'USD').amount;
  const priceB = convert(b.totalPrice ?? b.price, 'USD').amount;
  const priceRatio = Math.min(priceA, priceB) / Math.max(priceA, priceB, 1);
  return priceRatio > 0.5; // wildly different prices for a "similar" title are usually different items
}

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    let p = this.parent.get(x) ?? x;
    if (p !== x) { p = this.find(p); this.parent.set(x, p); }
    return p;
  }
  union(a: string, b: string): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/**
 * Clusters listings that are almost certainly the same physical item across
 * providers. Blocking key keeps this near-linear even at several thousand
 * listings: only candidates sharing a block are ever compared pairwise.
 */
export function dedupeListings(listings: Listing[]): { groups: ListingGroup[]; singletons: Listing[] } {
  const uf = new UnionFind();
  const byBlock = new Map<string, Listing[]>();
  for (const l of listings) {
    const key = blockingKey(l);
    (byBlock.get(key) ?? byBlock.set(key, []).get(key)!).push(l);
    uf.find(l.id);
  }

  for (const bucket of byBlock.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        if (similar(bucket[i]!, bucket[j]!)) uf.union(bucket[i]!.id, bucket[j]!.id);
      }
    }
  }

  const clusters = new Map<string, Listing[]>();
  for (const l of listings) {
    const root = uf.find(l.id);
    (clusters.get(root) ?? clusters.set(root, []).get(root)!).push(l);
  }

  const groups: ListingGroup[] = [];
  const singletons: Listing[] = [];
  for (const members of clusters.values()) {
    if (members.length === 1) { singletons.push(members[0]!); continue; }
    const sorted = [...members].sort((a, b) => (b.score.composite - a.score.composite) || (priceUsd(a) - priceUsd(b)));
    const primary = sorted[0]!;
    const bestPrice = sorted.reduce<Money>((min, l) => {
      const usd = priceUsd(l);
      return usd < convert(min, 'USD').amount ? (l.totalPrice ?? l.price) : min;
    }, primary.totalPrice ?? primary.price);
    const prices = sorted.map(priceUsd);
    const spread = prices.length > 1 ? ((Math.max(...prices) - Math.min(...prices)) / Math.min(...prices)) * 100 : 0;
    const groupId = `grp:${primary.id}`;
    for (const m of sorted) m.groupId = groupId;
    groups.push({
      id: groupId,
      primary,
      sources: sorted,
      bestPrice,
      priceSpreadPct: Math.round(spread),
      providerIds: [...new Set(sorted.map((l) => l.provider.id))],
    });
  }

  return { groups, singletons };
}

function priceUsd(l: Listing): number {
  return convert(l.totalPrice ?? l.price, 'USD').amount;
}
