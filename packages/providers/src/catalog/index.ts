import type { Provider } from '@pc-scout/core';
import { marketplaceProviders } from './marketplaces.js';
import { classifiedsProviders } from './classifieds.js';
import { communityProviders } from './community.js';
import { dealsProviders } from './deals.js';
import { fileOnlyProviders, restrictedMarkets } from './secondary-sources.js';
import { refurbProviders } from './refurb.js';
import { retailerProviders } from './retailers.js';
import { comparisonProviders } from './comparison.js';
import { storefrontProviders } from './storefronts.js';
import { paidProviders } from './paid.js';

export const ALL_PROVIDERS: Provider[] = [
  ...marketplaceProviders,
  ...classifiedsProviders,
  ...communityProviders,
  ...dealsProviders,
  ...refurbProviders,
  ...fileOnlyProviders,
  ...restrictedMarkets,
  ...retailerProviders,
  ...comparisonProviders,
  ...storefrontProviders,
  ...paidProviders,
];

export class ProviderRegistry {
  private byId = new Map<string, Provider>();
  constructor(providers: Provider[] = ALL_PROVIDERS) {
    for (const p of providers) this.byId.set(p.definition.id, p);
  }
  all(): Provider[] { return [...this.byId.values()]; }
  enabled(): Provider[] { return this.all().filter((p) => p.definition.enabled); }
  get(id: string): Provider | undefined { return this.byId.get(id); }
  count(): number { return this.byId.size; }
}

export const defaultRegistry = new ProviderRegistry();

export {
  marketplaceProviders, classifiedsProviders, communityProviders, dealsProviders,
  refurbProviders, retailerProviders, comparisonProviders, storefrontProviders, paidProviders,
};
