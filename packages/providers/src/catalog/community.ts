import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { Money, RawListing } from '@pc-scout/core';

/** Reddit hardware-swap communities. Titles carry [USA-CA] [H] item [W] payment flair. */
const HARDWARE_SUBS = [
  { id: 'r-hardwareswap', sub: 'hardwareswap', name: 'r/hardwareswap', region: 'US' },
  { id: 'r-hwswapuk', sub: 'hardwareswapUK', name: 'r/hardwareswapUK', region: 'GB' },
  { id: 'r-buildapcsales', sub: 'buildapcsales', name: 'r/buildapcsales', region: 'US' },
  { id: 'r-bapcsalescanada', sub: 'bapcsalescanada', name: 'r/bapcsalescanada', region: 'CA' },
  { id: 'r-hwswapeu', sub: 'hardwareswapEU', name: 'r/hardwareswapEU', region: '*' },
  { id: 'r-homelabsales', sub: 'homelabsales', name: 'r/homelabsales', region: 'US' },
  { id: 'r-mousemarket', sub: 'MouseMarket', name: 'r/MouseMarket', region: '*' },
  { id: 'r-monitorsales', sub: 'monitorsales', name: 'r/monitorsales', region: '*' },
  { id: 'r-avexchange', sub: 'AVexchange', name: 'r/AVexchange', region: '*' },
];

type Community = (typeof HARDWARE_SUBS)[number];
type Post = Record<string, unknown>;

const codes: Record<string, string> = {
  USD: 'USD', 'US$': 'USD', CAD: 'CAD', 'CA$': 'CAD', 'C$': 'CAD',
  GBP: 'GBP', '£': 'GBP', EUR: 'EUR', '€': 'EUR', AUD: 'AUD', 'AU$': 'AUD',
};
const cash = /\b(?:paypal|cash|venmo|zelle|money|bank transfer|local cash|etransfer)\b/i;
const invalid = /\b(?:wtb|buying|wanted|looking to buy|giveaway|sold|traded|expired|closed|price check|out of stock|pending|trade only|retail price|originally paid|purchased for|bought for|msrp)\b|\[pc\]|~~/i;

// Avoid combining separate asks, local/shipped ranges, discounts, former
// prices and ambiguous currencies into one invented offer.
export function askingPrice(input: string, region: string): Money | undefined {
  if (input.length > 50_000) return;
  const text = input.replace(/\u00a0/g, ' ').replace(/\\\$/g, '$');
  const hits = [...text.matchAll(/(\b(?:US\$|CA\$|C\$|AU\$|USD|CAD|GBP|EUR|AUD)|[$£€])\s*(\d[0-9.,]{0,17})(?![0-9.,])|(?<![0-9.,])(\d[0-9.,]{0,17})\s*\b(USD|CAD|GBP|EUR|AUD)\b/gi)];
  if (!hits.length || invalid.test(text)) return;
  let amount: Money | undefined;
  for (const hit of hits) {
    const symbol = (hit[1] ?? hit[4]!).toUpperCase();
    const currency = symbol === '$' ? region === 'US' ? 'USD' : region === 'CA' ? 'CAD' : undefined : codes[symbol];
    if (!currency) return;
    const value = (hit[2] ?? hit[3]!).replace(/[.,]$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return;
    const price = Number(value.replaceAll(',', ''));
    if (!(price > 0 && price < 1_000_000)) return;
    const start = hit.index ?? 0;
    const before = text.slice(Math.max(0, start - 28), start);
    const after = text.slice(start + hit[0].length);
    if (/(?:\bwas|\bpaid|\bsave|\boff|\bshipping|\bbudget|\bworth|\bdiscount|\bcoupon|\bup to)\s*[:=]?\s*$/i.test(before)
      || /^\s*(?:[-–—/]\s*\d|to\s+\d|(?:off|discount|coupon|saved|extra|per|each|shipping|budget|usd|cad|gbp|eur|aud)\b|[kKmM]\b)/i.test(after)) return;
    if (amount && (amount.currency !== currency || amount.amount !== price)) return;
    amount = { amount: price, currency };
  }
  return amount;
}

function communityListing(post: Post, community: Community): RawListing | undefined {
  const title = typeof post.title === 'string' ? post.title.trim() : '';
  const body = typeof post.selftext === 'string' ? post.selftext.trim() : '';
  const text = title + '\n' + body;
  if (!title || post.removed_by_category || post.stickied || invalid.test(text)
    || invalid.test(String(post.link_flair_text ?? '')) || /^\[(deleted|removed)\]$/i.test(body)) return;
  if (typeof post.id !== 'string' || !/^[a-z\d]+$/i.test(post.id)
    || typeof post.permalink !== 'string' || !/^\/r\/[a-z\d_]+\/comments\//i.test(post.permalink)) return;
  const deals = /buildapcsales|bapcsalescanada/i.test(community.sub);
  const have = title.match(/\[h\]\s*(.+?)\s*\[w\]\s*(.+)$/i);
  if (have) {
    // A buyer offering cash in exchange for a GPU is not a GPU seller.
    if (cash.test(have[1]!) || !/[a-z]/i.test(have[1]!)) return;
    if (!cash.test(have[2]!) && !/[$£€]|\b(?:usd|cad|gbp|eur|aud)\b/i.test(have[2]!)) return;
  } else if (/\[w\]/i.test(title) || (!deals && !/\[(fs|wts)\]|\bfor sale\b/i.test(title))) return;
  const price = askingPrice(text, community.region);
  if (!price) return;
  const included = /\b(?:free shipping|shipping included|shipped)\b/i.test(text)
    && !/(?:\+|plus|buyer pays|excludes?)\s*(?:the\s*)?shipping\b/i.test(text);
  return {
    externalId: post.id, url: 'https://www.reddit.com' + post.permalink,
    title, listingType: deals ? 'fixed' : 'classified',
    images: typeof post.thumbnail === 'string' && /^https?:\/\//i.test(post.thumbnail) ? [post.thumbnail] : [],
    price, currency: price.currency, freeShipping: included || undefined,
    localPickupOnly: /\blocal (?:pickup )?only\b/i.test(text) || undefined,
    seller: deals ? { type: 'unknown' } : { type: 'private' },
    postedAt: typeof post.created_utc === 'number' ? post.created_utc : undefined,
  };
}

export const communityProviders = HARDWARE_SUBS.map((s) =>
  defineProvider({
    definition: {
      id: s.id, name: s.name, tier: 'T1', cost: 'free_open', category: 'community',
      regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
      rateLimit: { rps: 1, burst: 3 },
      notes: 'Explicit public asking prices only. Community access requires separate verification.',
    },
    fixtureCount: 20,
    async fetch(ctx) {
      const term = ctx.query.q?.trim() || (ctx.query.mode === 'part' ? ctx.query.category?.replaceAll('_', ' ') : '');
      const params = new URLSearchParams({ limit: String(Math.min(ctx.limit, 100)), raw_json: '1' });
      if (term) {
        params.set('q', term);
        params.set('restrict_sr', '1');
        params.set('sort', 'new');
      }
      const url = `https://www.reddit.com/r/${s.sub}/${term ? 'search' : 'new'}.json?${params}`;
      const data = await getJson<{ data?: { children?: Array<{ data?: Post }> } }>(
        url, { providerId: s.id, rateLimit: { rps: 1, burst: 3 }, signal: ctx.signal },
      );
      if (!Array.isArray(data.data?.children)) throw new Error('Invalid community listing response');
      return data.data.children.flatMap((post) => {
        const listing = post?.data && communityListing(post.data, s);
        return listing ? [listing] : [];
      });
    },
  }),
);
