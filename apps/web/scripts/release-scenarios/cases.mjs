// Synthetic, only ever served by the in-process transport in rehearsal.mjs.
// Documentation IPs pass normal offer URL checks. Never resolve or visit these links.
export const instant = Date.parse('2027-01-01T12:00:00Z');
const iso = offset => new Date(instant + offset).toISOString();
const item = (externalId, title, price, details) => ({
  externalId, title, price, currency: 'USD', url: 'https://192.0.2.1/' + externalId,
  availability: 'active', seller: { name: 'Synthetic store' }, location: { country: 'US' },
  postedAt: iso(-60_000), condition: 'new', ...details,
});
const memory = (id, layout, price, details) => item(id,
  'Corsair Vengeance 32GB DDR5 ' + layout + ' 4800 MT/s CL40 Desktop Memory Kit Black',
  price, { category: 'memory', ...details });
const kit = memory('kit', '2x16GB UDIMM', 92, {
  shippingCost: 4, identifiers: { upc: '036000291452', mpn: 'TEST-DDR5-KIT-A' },
  url: 'https://192.0.2.1/kit?variant=2',
});
const pc = (id, gpu, drives, condition) => item(id,
  'Gaming PC Ryzen 7 5800X ' + gpu + ' 32GB RAM ' + drives,
  720, { condition, freeShipping: true });
const mixed = '1TB NVMe SSD + 2TB HDD';
const lot = (id, end) => item(id, 'Lot of 3 damaged desktop computers for parts', 42, {
  condition: 'for parts', listingType: 'auction', isLot: true, lotSize: 3,
  auction: { bids: 4, currentBid: 42, endsAt: iso(end) },
  damageNotes: 'No power', localPickupOnly: true, buyerPremiumPercent: 12,
});
const damaged = {
  mode: 'pc', q: 'damaged', conditionGroups: ['broken'], listingTypes: ['auction'], excludeLots: false,
};
export const scenarios = [
  {
    name: 'ddr5',
    filters: { mode: 'part', q: 'DDR5', category: 'memory', memoryTypes: ['DDR5'], moduleCount: 2,
      memoryTotalMinGB: 32, memoryTotalMaxGB: 32, memoryFormFactors: ['UDIMM'], conditionGroups: ['new'] },
    feeds: {
      lab: [kit, kit, memory('single', '1x32GB UDIMM', 47),
        memory('laptop', '2x16GB SODIMM', 80), memory('cheap', '2x16GB UDIMM', 9),
        memory('broken', '2x16GB UDIMM', 4, { condition: 'for parts', description: 'Empty packaging only' })],
      mirror: [{ ...kit, price: 94 }],
    },
    expected: ['lab:cheap', 'lab:kit', 'mirror:kit'], groups: 2, unknownShipping: ['lab:cheap'],
  },
  {
    name: 'gaming',
    filters: { mode: 'pc', q: 'gaming', requireDiscreteGpu: true, requireNVMe: true, requireHDD: true,
      conditionGroups: ['refurbished', 'used'] },
    feeds: { lab: [
      pc('gaming', 'RTX 4070', mixed, 'manufacturer refurbished'),
      pc('igpu', 'integrated graphics', mixed, 'used'),
      pc('one-drive', 'RTX 4070', '1TB NVMe SSD', 'used'),
      pc('spares', 'RTX 4070', mixed, 'parts only'),
    ] },
    expected: ['lab:gaming'], groups: 1, unknownShipping: [],
  },
  {
    name: 'auction', filters: damaged,
    feeds: { lab: [lot('lot', 120_000), lot('expired', -1)] },
    expected: ['lab:lot'], groups: 1, unknownShipping: [],
  },
  {
    name: 'closing', filters: damaged, advanceAtPreview: 1_000,
    feeds: { lab: [lot('closing', 1_000)] },
    expected: [], groups: 0, unknownShipping: [],
  },
];

export const flatten = rows => rows.flatMap(row => row.sources ?? [row]);
export const ids = listings => listings.map(row => row.id).sort();
