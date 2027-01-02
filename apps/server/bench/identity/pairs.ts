import type { RawListing } from '@pc-scout/core';

export const suiteVersion = 'pc85.synthetic.v1';
export type Pair = {
  id: string;
  stratum: string;
  rule: string;
  product: 'same' | 'incompatible' | 'insufficient';
  offer: 'same' | 'distinct' | 'insufficient';
  left: RawListing;
  right: RawListing;
};

// Freeze the PC-47 cross-provider controls apart from the code under test.
type Patch = Partial<RawListing>;
const identifiers = { upc: '036000291452', mpn: 'KIT-32A' };
const base = { title: 'DDR5 2x16GB UDIMM', identifiers, structured: { brand: 'Maker' } };
const attributes = (fields: Record<string, string | number | boolean>): Patch =>
  ({ structured: { brand: 'Maker', ...fields } });
const revision = (rev: string) => attributes({ revision: rev });
const positives: [string, Patch, Patch][] = [
  ['EAN and UPC aliases', {}, { identifiers: { ean: '0036000291452', mpn: 'KIT-32A' } }],
  ['punctuation preserved across case', {}, { identifiers: { ...identifiers, mpn: 'kit-32a' } }],
  ['stock differs', { quantity: 2 }, { quantity: 47 }],
  ['single-letter revision', revision('a'), revision('A')],
  ['identical kit', {}, { title: 'DDR5 32GB (2 × 16GB) UDIMM' }],
  ['same refurbished model', {}, { condition: 'seller refurbished' }],
];
const negatives: [string, Patch, Patch][] = [
  ['single-letter revision changed', revision('a'), revision('B')],
  ['single-digit revision omitted', revision('1'), {}],
  ['structured vs title revision', { title: base.title + ' Rev A' }, { title: base.title + ' Rev A', ...revision('B') }],
  ['conflicting structured revision aliases', {}, attributes({ revision: 'A', rev: 'B' })],
  ['conflicting MPN aliases', {}, attributes({ 'manufacturer part number': 'KIT-32B' })],
  ['conflicting manufacturer aliases', {}, attributes({ manufacturer: 'Other' })],
  ['conflicting GTINs', {}, { identifiers: { ...identifiers, ean: '4006381333931' } }],
  ['misleading title MPN', {}, { title: base.title + ' MPN: KIT-32B' }],
  ['refurb alternate part', {}, { condition: 'refurbished', identifiers: { ...identifiers, mpn: 'KIT-32A-R' } }],
  ['declared pack vs no pack', {}, attributes({ 'pack size': 2 })],
  ['different structured pack sizes', attributes({ 'items per pack': 2 }), attributes({ 'items per pack': 3 })],
  ['title packages', {}, { title: base.title + ' 2 pieces' }],
  ['declared lot', {}, { isLot: true, lotSize: 4 }],
  ['bundle', {}, { title: 'Bundle ' + base.title }],
  ['individual stick', {}, { title: 'DDR5 1x32GB UDIMM' }],
  ['same total, different kit', {}, { title: 'DDR5 4x8GB UDIMM' }],
  ['contradictory structured capacities', {}, attributes({ 'memory.totalGB': 32, 'memory.moduleGB': 16, 'memory.modules': 3 })],
  ['incompatible profile capabilities', attributes({ 'memory.xmp': false }), attributes({ 'memory.xmp': true })],
  ['disputed ECC claim', {}, attributes({ 'memory.ecc': true, ECC: false })],
];

export function syntheticPairs(): Pair[] {
  const pairs: Pair[] = [];
  function add(stratum: string, rule: string, product: Pair['product'], a: Patch, b: Patch,
      offer: Pair['offer'] = 'distinct') {
    const raw = (id: string, patch: Patch): RawListing => ({
      externalId: id, url: 'https://shop.merchant.org/item/' + id, condition: 'new',
      availability: 'active', seller: { name: id }, category: 'memory', price: id === 'a' ? 125 : 99, ...base, ...patch,
    });
    pairs.push({ id: stratum + '-' + pairs.length, stratum, rule, product, offer, left: raw('a', a), right: raw('b', b) });
  }

  for (const [rule, a, b] of positives) add('pc47', rule, 'same', a, b);
  for (const [rule, a, b] of negatives) add('pc47', rule, 'incompatible', a, b);

  for (const [index, size] of [4, 8, 12, 16, 24, 32, 48, 64].entries()) {
    const title = 'DDR5 2x' + size + 'GB UDIMM';
    const kit = { title, identifiers: { ...identifiers, mpn: 'MEM-KIT-' + (2 * size) + 'A' } };
    const stick = { ...kit, title: 'DDR5 1x' + (2 * size) + 'GB UDIMM' };
    const shared = { ...kit, seller: { name: 'Same shop' }, url: 'https://shop.merchant.org/offer/' + size };
    const code = (suffix: string) => ({ ...kit, identifiers: { ...kit.identifiers, mpn: kit.identifiers.mpn + suffix } });
    const sku = { title, identifiers: { sku: 'retailer-' + size } };
    add('ram', 'module count', 'incompatible', kit, stick);
    add('ram', 'EXPO', 'incompatible', { ...kit, ...attributes({ 'memory.expo': false }) },
      { ...kit, ...attributes({ 'memory.expo': true }) });
    add('ram', 'tracking mirror', 'same', shared, { ...shared, url: shared.url + '?utm_source=feed' }, 'same');

    add('lot', 'auction lot', 'incompatible', kit, { ...kit, listingType: 'auction', isLot: true, lotSize: size });
    add('lot', 'kit bundle', 'incompatible', kit, { ...kit, title: 'Bundle ' + title });
    add('lot', 'pack of kits', 'incompatible', kit, { ...kit, ...attributes({ 'pack size': size }) });

    add('accessory', 'parent name', 'incompatible', kit, { ...kit, category: 'other', title: 'Heatsink for ' + title });
    add('accessory', 'empty box', 'incompatible', kit, { ...code('-BOX'), title: title + ' box only' });
    add('accessory', 'missing part key', 'insufficient', kit, { ...sku, category: 'other', title: 'Cover for ' + title });
    add('suffix', 'regional suffix', 'incompatible', code('-US'), code('-EU'));
    add('suffix', 'punctuation', 'incompatible', code('.' + index), code('-' + index));
    add('suffix', 'revision omitted', 'insufficient', { ...kit, ...revision(String(index + 1)) }, kit);

    add('refurb', 'recertified SKU', 'incompatible', shared, { ...shared, ...code('-R'), condition: 'refurbished' });
    add('refurb', 'condition only', 'same', shared, { ...shared, condition: 'seller refurbished' });
    add('refurb', 'replaced module', 'incompatible', kit, { ...stick, condition: 'seller refurbished' });
    add('recycled', 'same seller SKU only', 'insufficient', sku, sku, 'insufficient');
    add('recycled', 'reused URL', 'incompatible', shared, { ...shared, ...revision('R' + index), ...stick });
    add('recycled', 'invalid check digit', 'insufficient', kit,
      { ...kit, identifiers: { ...kit.identifiers, upc: '036000291453' } });
  }
  return pairs;
}
