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

// Merchant date-only ranges include the complete final day. A missing time zone means UTC.
export function retailInstant(value: string, end = false): number {
  const match = /^(\d{4}-\d\d-\d\d)(?:T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(Z|[+-]\d\d:?\d\d)?)?$/.exec(value);
  if (!match) return NaN;
  const day = Date.parse(match[1]!);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return NaN;
  if (!match[2]) return day + (end ? 86_400_000 : 0);
  return Date.parse(value + (match[4] ? '' : 'Z'));
}

/** Product selectors can be meaningful. Never carry account hints, signed
 * links or tracking parameters into stable offer identities or previews. */
export function publicProductLink(url: URL): string | undefined {
  if (url.username || url.password || !/^https?:$/.test(url.protocol)) return;
  for (const key of [...url.searchParams.keys()]) {
    if (/token|signature|password|api[-_]?key|credential|session|authorization|^sig$|^auth$/i.test(key)) return;
    if (/^(utm_|fbclid$|gclid$|msclkid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  url.searchParams.sort();
  if (url.href.length <= 2048) return url.href;
}
