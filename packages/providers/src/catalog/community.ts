import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { RawListing } from '@pc-scout/core';
import { askingPrice, closedOrAmbiguous } from '../transports/asking-price.js';
export { askingPrice };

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

const cash = /\b(?:paypal|cash|venmo|zelle|money|bank transfer|local cash|etransfer)\b/i;

function communityListing(post: Post, community: Community): RawListing | undefined {
  const title = typeof post.title === 'string' ? post.title.trim() : '';
  const body = typeof post.selftext === 'string' ? post.selftext.trim() : '';
  const text = title + '\n' + body;
  if (!title) return rejectRow('parse_drift');
  if (post.removed_by_category || post.stickied || closedOrAmbiguous.test(text)
    || closedOrAmbiguous.test(String(post.link_flair_text ?? '')) || /^\[(deleted|removed)\]$/i.test(body)) return rejectRow('not_offer');
  if (typeof post.id !== 'string' || !/^[a-z\d]+$/i.test(post.id)) return rejectRow('missing_id');
  if (typeof post.permalink !== 'string' || !/^\/r\/[a-z\d_]+\/comments\//i.test(post.permalink)) return rejectRow('invalid_link');
  const deals = /buildapcsales|bapcsalescanada/i.test(community.sub);
  const have = title.match(/\[h\]\s*(.+?)\s*\[w\]\s*(.+)$/i);
  if (have) {
    // A buyer offering cash in exchange for a GPU is not a GPU seller.
    if (cash.test(have[1]!) || !/[a-z]/i.test(have[1]!)) return rejectRow('not_offer');
    if (!cash.test(have[2]!) && !/[$£€]|\b(?:usd|cad|gbp|eur|aud)\b/i.test(have[2]!)) return rejectRow('not_offer');
  } else if (/\[w\]/i.test(title) || (!deals && !/\[(fs|wts)\]|\bfor sale\b/i.test(title))) return rejectRow('not_offer');
  const price = askingPrice(text, community.region);
  if (!price) return rejectRow('missing_price');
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
      const children = data?.data?.children;
      if (!Array.isArray(children)) invalidLayout('Invalid community listing response');
      return children.flatMap((post) => {
        if (!post?.data) { rejectRow('unsupported_layout'); return []; }
        const listing = communityListing(post.data, s);
        return listing ? [listing] : [];
      });
    },
  }),
);
