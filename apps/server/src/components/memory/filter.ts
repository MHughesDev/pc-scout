import { validAttributeFilters, type AttributeFilters } from '@pc-scout/core';
import type { Kit } from './kits.js';
import { profiles } from './profiles.js';

export interface Offer {
  unit: 'kit' | 'module';
  units: number;
  modulesPerUnit: number;
  moduleGB: number;
  mpn: string;
  revision: string;
  maker: string;
}
export function memoryOffer(kit: Kit, offer: Offer, filters: AttributeFilters<'memory'>) {
  if (!validAttributeFilters('memory',filters)) throw Error('invalid-memory-predicate');
  const reasons = [...kit.reasons];
  if (!kit.compatibility) reasons.push('permission-required');
  if (offer.mpn !== kit.mpn || offer.maker !== kit.maker || offer.revision !== kit.revision) reasons.push('wrong-part');
  if (offer.unit !== kit.unit || offer.modulesPerUnit !== kit.attributes['memory.modules'] ||
      offer.moduleGB !== kit.attributes['memory.moduleGB']) reasons.push('different-layout');
  if (!Number.isSafeInteger(offer.units) || offer.units < 1 || offer.units > 1024 ||
      (kit.attributes['memory.saleUnits'] !== undefined && kit.attributes['memory.saleUnits'] !== offer.units)) {
    reasons.push('unmatched-quantity');
  }
  const rows = profiles(kit);
  const matches = rows.filter(p => {
    if (reasons.length || p.issues.length) return false;
    const values: Record<string,unknown> = { ...kit.attributes,...p.attributes,'memory.saleUnits':offer.units };
    // A kit-wide label does not make an XMP row an EXPO row or vice versa.
    delete values['memory.xmp'];
    delete values['memory.expo'];
    if (p.attributes['memory.profile'] === 'XMP') values['memory.xmp'] = true;
    if (p.attributes['memory.profile'] === 'EXPO') values['memory.expo'] = true;
    if (p.attributes['memory.cas'] === undefined) delete values['memory.cas'];
    return Object.entries(filters).every(([field,want]) => {
      const got = values[field];
      if (want === null) return got === undefined;
      if (typeof want === 'object') return typeof got === 'number' &&
        (want.min === undefined || got >= want.min) && (want.max === undefined || got <= want.max);
      if (typeof want === 'string') return typeof got === 'string' && got.toLowerCase() === want.trim().toLowerCase();
      return want === got;
    });
  });
  return { active:kit.active, maker:kit.maker, mpn:kit.mpn, revision:kit.revision, attributes:kit.attributes,
    unit:kit.unit, sale:offer, reasons, matches, profiles:rows, complete:rows.filter(p=>!p.issues.length).length };
}
