import { defineProvider } from './define.js';
import { retailProvider } from './retail.js';
import { retailProfiles } from './retail-profiles.js';

// No network destinations for illustrative examples.
const SAMPLES = [
  { id: 'shop-blackview', name: 'Modding & repair shop (sample)', region: 'US' },
  { id: 'woo-pc-repair-shop', name: 'Local PC Repair Co-op (sample)', region: 'US' },
  { id: 'woo-refurb-shop-uk', name: 'UK Refurb Shop (sample)', region: 'GB' },
];

export const storefrontProviders = [
  ...retailProfiles.filter(p => p.group === 'boutique').map(p => retailProvider(p.id)),
  ...SAMPLES.map((s) =>
    defineProvider({
      definition: {
        id: s.id, name: s.name, tier: 'T4', cost: 'free_open', category: 'boutique',
        regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
        rateLimit: { rps: 1 }, notes: 'Example storefront for demo searches only.',
      },
      fixtureCount: 12,
    }),
  ),
];
