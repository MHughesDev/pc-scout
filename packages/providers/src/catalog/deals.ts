import { defineProvider } from './define.js';
import { fetchRssItems } from '../transports/rss.js';

const DEAL_FEEDS = [
  { id: 'slickdeals-computers', name: 'Slickdeals (Computers)', url: 'https://slickdeals.net/newsearch.php?rss=1&q=pc&forumchoice%5B%5D=9', region: 'US' },
  { id: 'ozbargain', name: 'OzBargain', url: 'https://www.ozbargain.com.au/deals/feed', region: 'AU' },
  { id: 'hotukdeals', name: 'HotUKDeals', url: 'https://www.hotukdeals.com/rss/search?q=pc', region: 'GB' },
  { id: 'dealnews', name: 'DealNews (Computers)', url: 'https://www.dealnews.com/rss.xml?cat=Computers', region: 'US' },
];

export const dealsProviders = DEAL_FEEDS.map((f) =>
  defineProvider({
    definition: {
      id: f.id, name: f.name, tier: 'T5', cost: 'free_open', category: 'deals',
      listingTypes: ['fixed'], unsupportedFilters: ['radiusKm', 'hasImages'],
      regions: [f.region], kinds: ['pc', 'part'], nativeFacets: [],
      rateLimit: { rps: 1, burst: 2 }, notes: 'Published RSS feed.',
    },
    fixtureCount: 15,
    async fetch(ctx) {
      return fetchRssItems({ url: f.url, region: f.region, query: ctx.query.q, providerId: f.id, rateLimit: { rps: 1, burst: 2 }, signal: ctx.signal });
    },
  }),
);
