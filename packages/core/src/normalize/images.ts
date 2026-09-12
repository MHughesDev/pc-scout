import type { Image } from '../types/listing.js';

/**
 * Providers hand out thumbnails. The card grid wants the big version, and
 * every platform encodes size in the URL differently, so upgrade what we can
 * recognise and keep the original as the thumb.
 */
const UPGRADES: Array<[RegExp, string]> = [
  // eBay: .../s-l64.jpg → s-l1600.jpg
  [/(i\.ebayimg\.com\/.+\/)s-l\d+(\.\w+)/i, '$1s-l1600$2'],
  // Shopify: ..._100x100.jpg → the unsuffixed original
  [/(cdn\.shopify\.com\/.+?)_(\d+x\d*|small|medium|large|compact|grande|pico|icon|thumb)(\.\w+)/i, '$1$3'],
  // Craigslist: ..._300x300.jpg → _600x450.jpg
  [/(images\.craigslist\.org\/.+?)_\d+x\d+(\.\w+)/i, '$1_600x450$2'],
  // Generic "?w=200&h=200" style resizers
  [/([?&])(w|width)=\d+/i, '$1$2=1600'],
  [/([?&])(h|height)=\d+/i, '$1$2=1600'],
  // Mercari / generic "/thumb/" path segments
  [/\/(thumb|thumbs|small|tiny)\//i, '/large/'],
];

export function upgradeImageUrl(url: string): string {
  let out = url;
  for (const [re, replacement] of UPGRADES) {
    if (re.test(out)) out = out.replace(re, replacement);
  }
  return out;
}

export function normalizeImages(
  raw: Array<string | { url?: string; src?: string; link?: string; width?: number; height?: number } | null | undefined>,
): Image[] {
  const seen = new Set<string>();
  const out: Image[] = [];
  for (const item of raw) {
    if (!item) continue;
    const src = typeof item === 'string' ? item : (item.url ?? item.src ?? item.link);
    if (!src) continue;
    let url = src.trim();
    if (!url) continue;
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:/i.test(url)) continue;
    const full = upgradeImageUrl(url);
    if (seen.has(full)) continue;
    seen.add(full);
    out.push({
      url: full,
      thumb: full === url ? undefined : url,
      width: typeof item === 'object' ? item.width : undefined,
      height: typeof item === 'object' ? item.height : undefined,
    });
  }
  return out;
}
