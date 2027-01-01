import { extractPartSpecs, type PartCategory } from '@pc-scout/core';
import { canonicalGtin, conflicts, identityOf, manufacturerKey, type Snapshot } from './identity.js';
import type { Row, Week } from '../market/refresh.mjs';

const categories: Readonly<Record<string, PartCategory>> = {
  cpu: 'cpu', gpu: 'gpu', ram: 'memory', mobo: 'motherboard', ssd: 'storage', hdd: 'storage',
  psu: 'psu', case: 'case',
};

function keys(row: Row) {
  const code = row[5] && canonicalGtin(row[5]);
  return { gtin: code ? 'gtin:' + code : undefined, mpn: manufacturerKey(row[3], row[4]) };
}

function evidence(row: Row) {
  const [, category, title, brand, mpn, upc] = row;
  const parsed = extractPartSpecs({
    title, category: categories[category], structured: { brand, mpn: mpn ?? undefined },
  });
  const identity = identityOf({ ...parsed, kind: 'part', title, region: 'US',
    identifiers: { mpn: mpn ?? undefined, upc: upc ?? undefined } });
  return { identity, specs: parsed.specs };
}

// Finish words can veto an otherwise matching pair. They never supply an
// identifier or fill missing hardware fields.
function finishes(title: string) {
  return [...new Set(title.toLowerCase().replace(/\bgrey\b/g, 'gray')
    .match(/\b(?:black|white|silver|gray|pink|red|blue)\b/g))].sort().join(' ');
}

type Sample = { week: Week; row: Row; generated: string };
const review = (reason: string) => ({ status: 'review' as const, reason });
const excluded = (reason: string) => ({ status: 'excluded' as const, reason });

/** Index only explicit identifiers. Parse title/spec fields lazily and only to
 * reject conflicting candidates. A similar title never contributes a key. */
export function referenceIndex(weeks: Week[]) {
  const aliases = new Map<string, Set<number>>();
  const series = new Map<number, Sample[]>();
  const revised = new Set<number>();
  for (const week of [...weeks].sort((a, b) => a.week.localeCompare(b.week))) {
    for (const row of week.rows) {
      const id = row[0];
      const samples = series.get(id) ?? [];
      const prior = samples.at(-1)?.row;
      if (prior && [1, 3, 4, 5].some(i => row[i] !== prior[i])) revised.add(id);
      samples.push({ week, row, generated: week.feeds[row[6]]!.generated });
      series.set(id, samples);
      for (const key of Object.values(keys(row))) {
        if (!key) continue;
        const ids = aliases.get(key) ?? new Set<number>();
        ids.add(id);
        aliases.set(key, ids);
      }
    }
  }
  const ambiguous = new Set<number>();
  let sharedGtins = 0, sharedMpns = 0, withGtin = 0, withMpn = 0, invalidGtin = 0;
  for (const [key, ids] of aliases) {
    if (ids.size === 1) continue;
    if (key.startsWith('gtin:')) sharedGtins++;
    else sharedMpns++;
    for (const id of ids) ambiguous.add(id);
  }
  for (const samples of series.values()) {
    const row = samples.at(-1)!.row;
    const { gtin, mpn } = keys(row);
    if (gtin) withGtin++;
    else if (row[5]) invalidGtin++;
    if (mpn) withMpn++;
  }
  const coverage = {
    products: series.size, withGtin, withMpn, invalidGtin, sharedGtins, sharedMpns,
    ambiguousProducts: ambiguous.size, revisedProducts: revised.size,
  };

  function match(offer: Snapshot, observedMs: number) {
    if (offer.kind !== 'part' || offer.specs.kind !== 'part' || offer.listingType !== 'fixed' ||
        offer.condition !== 'new' || offer.price.currency !== 'USD' || !(offer.price.amount > 0) ||
        offer.region !== 'US' || offer.damageNotes) return excluded('incomparable_offer');
    const identity = identityOf(offer);
    if (offer.isLot || offer.lotSize || identity.problem === 'mixed_offer' ||
        (identity.variant.packSize ?? 1) !== 1 || (offer.specs.quantity ?? 1) !== 1) return excluded('multiple_items');
    if (offer.flags.length || offer.quantity === 0) return excluded('incomparable_offer');
    if (identity.problem || offer.specs.attributeConflicts?.length) return review('identity_evidence');
    const candidates = new Set<number>();
    for (const key of identity.keys) for (const id of aliases.get(key) ?? []) candidates.add(id);
    const [id] = candidates;
    if (!id) return excluded('no_reference');
    if (candidates.size !== 1 || ambiguous.has(id)) return review('ambiguous_identifiers');
    if (revised.has(id)) return review('revised_identifiers');

    // A later release can reveal an identity conflict, but its prices must
    // never leak into the comparison for an earlier observation.
    const sample = series.get(id)!.findLast(s => Date.parse(s.generated) <= observedMs);
    if (!sample) return excluded('no_prior_release');
    const { row, week, generated } = sample;
    const { identity: reference, specs } = evidence(row);
    const offerFields = offer.specs.attributes;
    const fieldConflict = Object.entries(specs.attributes ?? {}).some(([name, value]) =>
      !name.startsWith('product.') && offerFields?.[name] !== undefined && offerFields[name] !== value);
    const listedFinish = finishes(offer.title), archiveFinish = finishes(row[2]);
    if ((listedFinish && archiveFinish && listedFinish !== archiveFinish) ||
        reference.problem || fieldConflict || specs.attributeConflicts?.length ||
        identity.keys.some(key => !reference.keys.includes(key)) ||
        (specs.quantity ?? 1) !== 1 || conflicts(identity, reference)) return review('variant_mismatch');
    if (row[1] === 'ram' && (!specs.memory?.modules || !specs.memory.moduleGB ||
        !specs.memory.type)) return review('missing_kit_layout');
    const [cents, store, retailers] = row[9][6]!;
    const site = week.feeds[row[6]]!.site;
    return {
      status: 'matched' as const, id, name: row[2], maker: row[3], mpn: row[4], gtin: reference.gtin ?? null,
      matchedBy: identity.keys.map(k => k.startsWith('gtin:') ? 'GTIN' : 'maker and MPN'),
      week: week.week, date: week.to, generated, currency: 'USD', cents, retailers,
      store: store === null ? null : week.stores[store], url: row[7],
      source: 'https://github.com/pricify-ai/pc-hardware-prices/blob/' + week.revision +
        '/data/' + week.week.replace('-', '/') + '/json/' + site + '.json',
    };
  }
  return { coverage, match };
}
