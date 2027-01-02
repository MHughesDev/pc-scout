import { normalizeLabel } from './relationships.js';

export function declaredLabel(value: unknown) {
  const label = normalizeLabel(value);
  if (!label || /^(?:N\/?A|NONE|UNBRANDED|GENERIC|OEM|UNKNOWN|UNSPECIFIED|NOT APPLICABLE|DOES NOT APPLY|NULL|UNDEFINED|-+)$/.test(label)) return;
  return label;
}

// Only explicitly stated territory codes. Reject an invalid or overlong
// list as a whole rather than make partial claims about delivery scope.
const territories = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
export function destinations(values: unknown) {
  if (!Array.isArray(values) || values.length > 256 || !values.length) return;
  const codes = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || !/^[a-zA-Z]{2}$/.test(value)) return;
    const code = value.toUpperCase();
    if (['ZZ','EU','UN','XA','XB','QO','EZ'].includes(code) || !territories.of(code)) return;
    codes.add(code);
  }
  return [...codes].sort();
}
