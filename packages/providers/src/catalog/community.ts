import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { RawListing } from '@pc-scout/core';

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

const FLAIR_CONDITION = /\[h\]/i;

function parseSwapTitle(title: string): { forSale: boolean; item: string } {
  const m = title.match(/\[h\]\s*([^[]+?)(?=\[w\]|$)/i);
  return { forSale: FLAIR_CONDITION.test(title), item: m ? m[1]!.trim() : title };
}

export const communityProviders = HARDWARE_SUBS.map((s) =>
  defineProvider({
    definition: {
      id: s.id, name: s.name, tier: 'T1', cost: 'free_open', category: 'community',
      regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
      rateLimit: { rps: 1, burst: 3 },
      notes: 'Reddit public .json listing endpoint; flair encodes have/want and location.',
    },
    fixtureCount: 20,
    async fetch(ctx) {
      const data = await getJson<{ data?: { children?: Array<{ data: Record<string, unknown> }> } }>(
        `https://www.reddit.com/r/${s.sub}/new.json?limit=${Math.min(ctx.limit, 100)}`,
        { providerId: s.id, rateLimit: { rps: 1, burst: 3 }, signal: ctx.signal },
      );
      const posts = data.data?.children ?? [];
      return posts
        .map((p) => p.data)
        .filter((d) => parseSwapTitle(String(d.title)).forSale || !/\[w\]/i.test(String(d.title)))
        .map((d): RawListing => ({
          externalId: String(d.id),
          url: `https://reddit.com${d.permalink}`,
          title: String(d.title),
          description: String(d.selftext ?? '').slice(0, 500),
          images: d.thumbnail && String(d.thumbnail).startsWith('http') ? [String(d.thumbnail)] : [],
          price: undefined, // extracted from title/body text during normalization
          seller: { name: String(d.author), type: 'private' },
          postedAt: Number(d.created_utc) * 1000,
        }));
    },
  }),
);
