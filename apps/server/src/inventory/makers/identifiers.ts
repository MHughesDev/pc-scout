import { canonicalGtin } from '@pc-scout/core';

type Codes = Partial<Record<'gtin' | 'upc' | 'ean' | 'sku', string>>;

// Accept the historic 13-digit "upc" column used by the bundled publication.
// Never silently reinterpret an 8-digit UPC-E as a GTIN-8.
export function tradeCodes(ids?: Codes) {
  const entries = (['gtin', 'upc', 'ean'] as const).flatMap(field => {
    const raw = ids?.[field];
    if (raw === undefined) return [];
    const width = typeof raw === 'string' && raw.length <= 40 ? raw.replace(/[ -]/g, '').length : 0;
    const eligible = field === 'upc' ? [12, 13].includes(width)
      : field === 'ean' ? [8, 13].includes(width) : width > 0;
    return [{ field, value: eligible ? canonicalGtin(raw) : undefined }];
  });
  const invalid = entries.filter(e => !e.value).map(e => e.field);
  const valid = [...new Set(entries.flatMap(e => e.value ? [e.value] : []))];
  const conflict = valid.length > 1;
  return { invalid, conflict, valid, gtin: !invalid.length && !conflict ? valid[0] : undefined };
}

export type StoreScope = { provider: string; region: string; seller: string };
export function sellerCandidate(ids: Codes | undefined, scope?: StoreScope) {
  if (!scope || ids?.sku === undefined) return;
  const parts = [scope.provider, scope.region, scope.seller, ids.sku];
  if (parts.some(s => typeof s !== 'string' || !s || s.trim() !== s || s.length > 128 || /[\u0000-\u001f]/.test(s))) return;
  return JSON.stringify(['seller-sku', ...parts]);
}
