/** Text hygiene shared by every parser and by the dedupe fingerprints. */

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{20E3}]/gu;
const DECORATION = /[★☆✅✔️❗❤️🔥⚡➡️»«|]{1,}/gu;

/** Marketing noise that carries no information about the product. */
const SPAM_PHRASES = [
  'free shipping', 'fast shipping', 'ships fast', 'same day dispatch', 'brand new sealed',
  'best price', 'lowest price', 'hot sale', 'limited time', 'must see', 'look',
  'l@@k', 'wow', 'rare', 'genuine', 'authentic', 'uk stock', 'us seller', 'fast dispatch',
  'buy it now', 'free postage', 'top quality', 'high quality', 'great deal', 'sale',
  'read description', 'see photos', 'see pics', 'no reserve', 'ship worldwide',
];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'w', 'of', 'in', 'on', 'to', 'from',
  'pc', 'computer', 'system', 'unit', 'item', 'listing', 'new', 'used', 'good',
]);

export function foldText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(EMOJI, ' ')
    .replace(DECORATION, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Human-facing cleanup: keeps the words, drops the shouting. */
export function cleanTitle(input: string): string {
  let t = foldText(input);
  const lower = t.toLowerCase();
  for (const phrase of SPAM_PHRASES) {
    if (lower.includes(phrase)) {
      t = t.replace(new RegExp(phrase.replace(/[.*+?^${}()|[\]\\@]/g, '\\$&'), 'gi'), ' ');
    }
  }
  // ALL CAPS titles read as shouting; title-case anything over 60% caps.
  const letters = t.replace(/[^a-zA-Z]/g, '');
  if (letters.length > 8 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6) {
    t = t.replace(/\b([A-Z])([A-Z]{2,})\b/g, (_, a: string, b: string) => a + b.toLowerCase());
  }
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—,.:]+|[\s\-–—,.:]+$/g, '').trim();
}

/** Token set used for fuzzy matching between listings. */
export function matchTokens(input: string): string[] {
  return foldText(input)
    .toLowerCase()
    .replace(/[^a-z0-9.+]+/g, ' ')
    .split(' ')
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Character shingles, used for Jaccard similarity in the dedupe clusterer. */
export function shingles(input: string, n = 4): Set<string> {
  const s = matchTokens(input).join(' ');
  const out = new Set<string>();
  for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
