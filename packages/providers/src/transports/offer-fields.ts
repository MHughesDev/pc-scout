/** Decimal fields from APIs, not free text. Never coerce null or whitespace to zero. */
export function decimal(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d{1,4})?$/.test(value))) return;
  const amount = Number(value);
  if (Number.isFinite(amount) && amount >= 0 && amount <= Number.MAX_SAFE_INTEGER / 10000) return amount;
}

export function offerId(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  if (typeof value === 'string' && value.trim() && !/^(?:undefined|null|0|nan)$/i.test(value.trim())) return value.trim();
}

/** A repeated page must be detectable even when every row was filtered out locally. */
export function stablePageKey(ids: unknown[]): string | undefined {
  const stable = ids.map(offerId).filter((id): id is string => !!id).sort();
  return stable.length ? JSON.stringify(stable) : undefined;
}
