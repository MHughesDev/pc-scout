import { defineProvider } from './define.js';
import { retailProvider } from './retail.js';
import { retailProfiles } from './retail-profiles.js';

export const retailerProviders = [
  ...retailProfiles.filter(p => p.group !== 'boutique').map(p => retailProvider(p.id)),
  // Legacy specialists stay demo-only. PC-17 owns surplus and refurb channels.
  defineProvider({
    definition: {
      id: 'theserverstore', name: 'The Server Store', tier: 'T6', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], categories: ['server_parts', 'storage', 'cpu', 'memory'],
      nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
    },
    fixtureCount: 15,
  }),
  defineProvider({
    definition: {
      id: 'unixsurplus', name: 'UnixSurplus', tier: 'T7', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], categories: ['server_parts', 'storage'],
      nativeFacets: ['q'], rateLimit: { rps: 0.5, burst: 2 },
    },
    fixtureCount: 10,
  }),
];
