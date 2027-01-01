/** Validate GTIN-8, UPC-A, EAN-13 and GTIN-14. Keep leading zeros intact.
 * A passing check digit proves syntax only, never manufacturer ownership. */
export function canonicalGtin(value: string): string | undefined {
  const digits = value.replace(/[ -]/g, '');
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^(\d)\1+$/.test(digits)) return;
  const padded = digits.padStart(14, '0');
  const sum = [...padded].reduce((n, d, i) => n + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return sum % 10 === 0 ? padded : undefined;
}
