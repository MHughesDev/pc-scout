import { canonicalGtin } from '@pc-scout/core';
import { tradeCodes } from './makers/identifiers.js';
export { canonicalGtin };
import { variantEvidence } from '@pc-scout/core';
import type { observation } from './observation.js';

import { reviewItem } from '@pc-scout/core';

export type Snapshot = NonNullable<ReturnType<typeof observation>>['snapshot'];

function label(raw: unknown, min = 2): string | undefined {
  if (typeof raw !== 'string') return;
  const literal = raw.trim().normalize('NFC').replace(/ +/g, ' ');
  const normalized = literal.toUpperCase();
  if (normalized.length !== literal.length) return;
  if (normalized.length < min || normalized.length > 96 || !/^[\p{L}\p{N}\p{M} .!+#_()/&-]+$/u.test(normalized)) return;
  if (/^(?:N\/?A|NONE|UNBRANDED|GENERIC|OEM|UNKNOWN|UNSPECIFIED|NOT APPLICABLE|DOES NOT APPLY|NULL|UNDEFINED|-+)$/i.test(normalized)) return;
  return normalized;
}

/** Preserve punctuation, suffixes and revision letters. A seller SKU is
 * scoped to a storefront. It cannot establish a global product identity. */
export function manufacturerKey(brand: unknown, part: unknown) {
  const maker = label(brand), mpn = label(part);
  if (maker && mpn && mpn.length >= 3 && /\d/.test(mpn) && !/^(?:0+|DDR\d[- ]?\d+)$/.test(mpn)) {
    return JSON.stringify(['mpn', maker, mpn]);
  }
}

type IdentityEvidence = Pick<Snapshot, 'kind' | 'title' | 'region' | 'specs' | 'identifiers' | 'flags' | 'provenance'> &
  Partial<Pick<Snapshot, 'lotSize' | 'isLot'>>;
export function identityOf(s: IdentityEvidence) {
  const spec = s.specs;
  const ids = s.identifiers;
  const codes = tradeCodes(ids);
  const gtin = codes.gtin;
  const manufacturer = label(spec.brand);
  const explicitMpn = label(ids?.mpn);
  const structuredMpn = spec.kind === 'part' && s.provenance?.mpn?.source === 'structured' ? label(spec.mpn) : undefined;
  const mpn = explicitMpn ?? structuredMpn;
  const ownBrand = s.provenance?.brand?.source === 'structured';
  const partKey = ownBrand ? manufacturerKey(manufacturer, mpn) : undefined;
  const keys: string[] = [];
  if (gtin) keys.push('gtin:' + gtin);
  if (partKey) keys.push(partKey);

  const model = label(spec.kind === 'part' ? spec.model : spec.modelLine);
  const attributes = spec.kind === 'part' ? spec.attributes : undefined;
  // Contradictions can veto a key, but title text can never create one.
  const revisions = [attributes?.['motherboard.revision'], attributes?.['product.revision'],
    ...Array.from(s.title.matchAll(/\brev(?:ision)?[.:\s-]+([a-z0-9]+(?:[._/-][a-z0-9]+)*)\b/gi), m => m[1])]
    .filter(v => v !== undefined).map(v => label(v, 1));
  const revision = revisions[0];
  const namedParts = Array.from(s.title.matchAll(/\b(?:mpn|p\/n|part number)\s*[:#]?\s*([a-z0-9][a-z0-9._/-]{2,95})\b/gi),
    match => label(match[1]));
  const pack = [attributes?.['product.packSize'], attributes?.['fan.packCount'], attributes?.['other.packCount'],
    spec.kind === 'part' ? spec.quantity : undefined,
    ...Array.from(s.title.matchAll(/\bpack\s+of\s+(\d{1,6})\b|\b(\d{1,6})[ -]pack\b/gi), m => Number(m[1] ?? m[2]))]
    .filter(v => v !== undefined);
  const mem = spec.memory;
  const detail = variantEvidence(s);
  const variant = {
    detail: detail.signature,
    model, revision, packSize: pack.length ? Number(pack[0]) : undefined,
    type: spec.kind === 'pc' ? spec.systemType : spec.category,
    configured: spec.kind === 'pc' && spec.configuration ? JSON.stringify(Object.entries(spec.configuration)
      .map(([role, item]) => [role, item.state, item.installed])) : undefined,
    cpu: spec.cpu?.model, gpu: spec.gpu?.modelId, vram: spec.gpu?.vramGB,
    ramType: mem?.type, capacity: mem?.totalGB, modules: mem?.modules, moduleGB: mem?.moduleGB,
    ramSpeed: mem?.speedMTs, ramForm: mem?.formFactor, cas: mem?.cas, ecc: mem?.ecc,
    rank: mem?.rank, profile: mem?.profile, voltageV: mem?.voltageV, timings: attributes?.['memory.timings'],
    xmp: attributes?.['memory.xmp'], expo: attributes?.['memory.expo'], onDieEcc: attributes?.['memory.onDieEcc'],
    xmpVersion: attributes?.['memory.xmpVersion'], expoVersion: attributes?.['memory.expoVersion'],
    driveForm: attributes?.['storage.formFactor'], driveProtocol: attributes?.['storage.protocol'],
    boardModel: attributes?.['motherboard.model'], vramType: attributes?.['gpu.vramType'],
    registered: mem?.registered, driveGB: spec.kind === 'pc' ? spec.storageTotalGB : spec.storage?.capacityGB,
    driveMedia: spec.kind === 'part' ? spec.storage?.media : undefined, watts: spec.psu?.watts,
  };
  let problem: string | undefined;
  if (codes.invalid.length) problem = 'invalid_gtin';
  else if (codes.conflict || (explicitMpn && structuredMpn && explicitMpn !== structuredMpn) ||
      (mpn && namedParts.some(part => part !== mpn)) || new Set(namedParts).size > 1 ||
      (spec.kind === 'part' && spec.attributeConflicts?.some(key => key === 'product.brand' || key === 'product.mpn'))) {
    problem = 'conflicting_identifiers';
  } else if (spec.kind === 'pc' && Object.values(spec.configuration ?? {}).some(c =>
      c.state === 'disputed' || c.state === 'optional')) problem = 'unresolved_configuration';
  else if (detail.veto) problem = detail.veto;
  else if (new Set(revisions).size > 1 || revisions.some(r => !r || /\d\.X(?:\b|$)|[/*]/.test(r)) ||
      new Set(pack).size > 1 || pack.some(n => typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) ||
      (spec.kind === 'part' && spec.attributeConflicts?.length)) problem = 'variant_conflict';
  else if (spec.kind === 'part') problem = reviewItem(spec, s.title).reason;
  if (!problem && !keys.length) problem = 'insufficient_evidence';
  return {
    kind: s.kind, keys, gtin, mpn, manufacturer, model, revision, region: label(s.region), variant, problem,
  };
}

export type Identity = ReturnType<typeof identityOf>;

/** Complete identifier agreement for membership. Unlike a pairwise price
 * comparison, an automatic group can attract many offers through a sparse
 * origin. An isolated maker or MPN is still evidence against that bridge. */
export function sameCatalogIdentifiers(a: Identity, b: Identity) {
  return a.gtin === b.gtin && a.manufacturer === b.manufacturer && a.mpn === b.mpn &&
    a.keys.length === b.keys.length && a.keys.every(key => b.keys.includes(key));
}

export function conflicts(a: Identity, b: Identity): boolean {
  if (a.kind !== b.kind) return true;
  // A manual association may supply a missing identifier. It must never
  // erase a contradictory observation from price or benchmark comparisons.
  if ([a, b].some(i => i.problem && i.problem !== 'insufficient_evidence')) return true;
  for (const key of ['gtin', 'manufacturer', 'mpn'] as const) {
    if (a[key] && b[key] && a[key] !== b[key]) return true;
  }
  for (const key of new Set([...Object.keys(a.variant), ...Object.keys(b.variant)]) as Set<keyof Identity['variant']>) {
    const av = a.variant[key], bv = b.variant[key];
    // An underspecified first observation must never bridge two incompatible variants.
    if (av !== bv) return true;
  }
  return false;
}
