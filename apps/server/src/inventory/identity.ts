import type { observation } from './observation.js';

export type Snapshot = NonNullable<ReturnType<typeof observation>>['snapshot'];

/** Validate GTIN-8, UPC-A, EAN-13 and GTIN-14. Keep leading zeros intact.
 * A passing check digit proves syntax only, never manufacturer ownership. */
export function canonicalGtin(value: string): string | undefined {
  const digits = value.replace(/[ -]/g, '');
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^(\d)\1+$/.test(digits)) return;
  const padded = digits.padStart(14, '0');
  const sum = [...padded].reduce((n, d, i) => n + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return sum % 10 === 0 ? padded : undefined;
}

function label(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return;
  const normalized = raw.trim().replace(/\s+/g, ' ').toUpperCase();
  if (normalized.length < 2 || normalized.length > 96 || !/^[\p{L}\p{N} .+#_()/&-]+$/u.test(normalized)) return;
  if (/^(?:N\/?A|NONE|UNBRANDED|GENERIC|OEM|UNKNOWN|UNSPECIFIED|NOT APPLICABLE|DOES NOT APPLY|NULL|UNDEFINED|-+)$/i.test(normalized)) return;
  return normalized;
}

export function identityOf(s: Snapshot) {
  const spec = s.specs;
  const ids = s.identifiers;
  const rawCodes = [ids?.gtin, ids?.upc, ids?.ean].filter((v) => v !== undefined);
  const codes = rawCodes.map((v) => typeof v === 'string' ? canonicalGtin(v) : undefined);
  const gtin = codes[0];
  const manufacturer = label(spec.brand);
  const explicitMpn = label(ids?.mpn);
  const structuredMpn = spec.kind === 'part' && s.provenance?.mpn?.source === 'structured' ? label(spec.mpn) : undefined;
  const mpn = explicitMpn ?? structuredMpn;
  const ownBrand = s.provenance?.brand?.source === 'structured';
  const reliableMpn = mpn && mpn.length >= 3 && /\d/.test(mpn) && !/^(?:0+|DDR\d[- ]?\d+)$/.test(mpn);
  const keys: string[] = [];
  if (gtin) keys.push('gtin:' + gtin);
  // Preserve punctuation, suffixes and revision letters. A seller SKU is
  // scoped to a storefront. It cannot establish a global product identity.
  if (reliableMpn && manufacturer && ownBrand) keys.push(JSON.stringify(['mpn', manufacturer, mpn]));

  const model = label(spec.kind === 'part' ? spec.model : spec.modelLine);
  const attributes = spec.kind === 'part' ? spec.attributes : undefined;
  const revision = label(attributes?.['motherboard.revision'] ?? attributes?.['product.revision']) ?? s.title.match(/\brev(?:ision)?[.:\s-]+([a-z0-9]+(?:\.[a-z0-9]+)*)\b/i)?.[1]?.toUpperCase();
  const pack = s.title.match(/\b(?:pack|lot)\s+of\s+(\d{1,4})\b/i)?.[1] ??
    s.title.match(/\b(\d{1,4})[ -]pack\b/i)?.[1];
  const mem = spec.memory;
  const variant = {
    model, revision, packSize: pack ? Number(pack) : undefined,
    type: spec.kind === 'pc' ? spec.systemType : spec.category,
    cpu: spec.cpu?.model, gpu: spec.gpu?.modelId, vram: spec.gpu?.vramGB,
    ramType: mem?.type, capacity: mem?.totalGB, modules: mem?.modules, moduleGB: mem?.moduleGB,
    ramSpeed: mem?.speedMTs, ramForm: mem?.formFactor, cas: mem?.cas, ecc: mem?.ecc,
    rank: mem?.rank, profile: mem?.profile, voltageV: mem?.voltageV, timings: attributes?.['memory.timings'],
    driveForm: attributes?.['storage.formFactor'], driveProtocol: attributes?.['storage.protocol'],
    boardModel: attributes?.['motherboard.model'], vramType: attributes?.['gpu.vramType'],
    registered: mem?.registered, driveGB: spec.kind === 'pc' ? spec.storageTotalGB : spec.storage?.capacityGB,
    driveMedia: spec.kind === 'part' ? spec.storage?.media : undefined, watts: spec.psu?.watts,
  };
  let problem: string | undefined;
  if (codes.some((c) => !c)) problem = 'invalid_gtin';
  else if (new Set(codes).size > 1 || (explicitMpn && structuredMpn && explicitMpn !== structuredMpn)) problem = 'conflicting_identifiers';
  else if (s.flags.includes('bundle') || s.flags.includes('lot')) problem = 'mixed_offer';
  else if (!keys.length) problem = 'insufficient_evidence';
  return {
    kind: s.kind, keys, gtin, mpn, manufacturer, model, revision, region: label(s.region), variant, problem,
  };
}

export type Identity = ReturnType<typeof identityOf>;

export function conflicts(a: Identity, b: Identity): boolean {
  if (a.kind !== b.kind) return true;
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
