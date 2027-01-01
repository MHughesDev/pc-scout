import { defineProvider } from './define.js';

interface Source {
  name: string;
  host: string;
  category: 'auction' | 'liquidation' | 'surplus' | 'refurbisher' | 'marketplace';
  regions: string[];
  lotsOnly?: boolean;
  reason?: string;
}

/** Domain bindings for licensed files. No endpoint or access grant is implied. */
export const secondarySources: ReadonlyMap<string, Source> = new Map<string, Source>([
  ['shopgoodwill', { name: 'ShopGoodwill', host: 'shopgoodwill.com', category: 'auction', regions: ['US'],
    reason: 'Personal Shopper is an account feature. No approved search API configured.' }],
  ['govdeals', { name: 'GovDeals', host: 'govdeals.com', category: 'surplus', regions: ['US', 'CA'] }],
  ['publicsurplus', { name: 'Public Surplus', host: 'publicsurplus.com', category: 'surplus', regions: ['US', 'CA'] }],
  ['municibid', { name: 'Municibid', host: 'municibid.com', category: 'surplus', regions: ['US'] }],
  ['allsurplus', { name: 'AllSurplus', host: 'allsurplus.com', category: 'surplus', regions: ['*'] }],
  ['hibid', { name: 'HiBid', host: 'hibid.com', category: 'auction', regions: ['US', 'CA'] }],
  ['propertyroom', { name: 'PropertyRoom', host: 'propertyroom.com', category: 'auction', regions: ['US'] }],
  ['bstock', { name: 'B-Stock', host: 'bstock.com', category: 'liquidation', regions: ['*'], lotsOnly: true }],
  ['liquidation-com', { name: 'Liquidation.com', host: 'liquidation.com', category: 'liquidation', regions: ['US', 'CA'], lotsOnly: true }],
  ['backmarket', { name: 'Back Market', host: 'backmarket.com', category: 'refurbisher', regions: ['US'] }],
  ['dell-outlet', { name: 'Dell Outlet', host: 'dell.com', category: 'refurbisher', regions: ['US'] }],
  ['hp-renew', { name: 'HP Renew', host: 'hp.com', category: 'refurbisher', regions: ['US'] }],
  ['lenovo-outlet', { name: 'Lenovo Outlet', host: 'lenovo.com', category: 'refurbisher', regions: ['US'] }],
  ['apple-refurb', { name: 'Apple Certified Refurbished', host: 'apple.com', category: 'refurbisher', regions: ['US', 'GB', 'DE'] }],
  ['newegg-refurb', { name: 'Newegg Refurbished', host: 'newegg.com', category: 'refurbisher', regions: ['US'] }],
  ['pcliquidations', { name: 'PC Liquidations', host: 'pcliquidations.com', category: 'refurbisher', regions: ['US'] }],
  ['discount-electronics', { name: 'Discount Electronics', host: 'discountelectronics.com', category: 'refurbisher', regions: ['US'] }],
  ['server-part-deals', { name: 'Server Part Deals', host: 'serverpartdeals.com', category: 'refurbisher', regions: ['US'] }],
  ['systemliquidation', { name: 'System Liquidation', host: 'systemliquidation.com', category: 'refurbisher', regions: ['US', 'CA'] }],
  ['servermonkey', { name: 'ServerMonkey', host: 'servermonkey.com', category: 'refurbisher', regions: ['US'] }],
  ['swappa', { name: 'Swappa', host: 'swappa.com', category: 'marketplace', regions: ['US'] }],
  ['jawa', { name: 'Jawa', host: 'jawa.gg', category: 'marketplace', regions: ['US'] }],
]);

export const fileOnlyProviders = [...secondarySources].map(([id, s]) => defineProvider({
  definition: {
    id, name: s.name, homepage: 'https://' + s.host, tier: 'T0', category: s.category,
    regions: s.regions, kinds: ['pc', 'part'], nativeFacets: [], enabled: false, cost: 'restricted',
    rateLimit: { rps: 1 }, disabledReason: s.reason ?? 'No verified collection grant. Licensed local files only.',
    notes: 'No online requests. See docs/SECONDARY.md for file requirements.',
  },
}));

export const restrictedMarkets = [
  ['facebook-marketplace', 'Facebook Marketplace', 'No approved Marketplace data access. No login automation.'],
  ['offerup', 'OfferUp', 'No authorized listing feed. Private GraphQL access disabled.'],
  ['mercari', 'Mercari', 'No authorized search feed. No browser or internal API collection.'],
].map(([id, name, reason]) => defineProvider({
  definition: {
    id: id!, name: name!, tier: 'T2', category: 'marketplace', cost: 'restricted', enabled: false,
    disabledReason: reason, regions: id === 'mercari' ? ['US', 'JP'] : id === 'offerup' ? ['US'] : ['*'],
    kinds: ['pc', 'part'], nativeFacets: [], rateLimit: { rps: 1 },
  },
}));
