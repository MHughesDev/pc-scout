import { defineProvider } from './define.js';
import { collectLittleBird } from '../transports/little-bird.js';

/** Deliberately absent from the registry. Only a bounded local trial can
 * select this public reader. Durable searches use the scoped retail route. */
export const littleBirdTrial = () => defineProvider({
  definition: {
    id: 'littlebird-au', name: 'Little Bird Electronics', tier: 'T1', cost: 'free_open', category: 'retailer',
    regions: ['AU'], currency: 'AUD', kinds: ['part'], requiresKeyword: true,
    nativeFacets: ['q'], listingTypes: ['fixed'], rateLimit: { rps: 0.75, burst: 1 },
  },
  fetch: collectLittleBird,
});
