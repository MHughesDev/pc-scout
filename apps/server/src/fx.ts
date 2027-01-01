import { setRates } from '@pc-scout/core';
import { validFx, type FxSnapshot } from './valuation/cost.js';
import type { ValuationInputs } from './valuation/inputs.js';

interface Feed {
  base_code?: string;
  time_last_update_unix?: number;
  rates?: Record<string, number>;
}

/** Use publication time, never fetch time. Keep the feed quote alongside a dated reciprocal. */
export function publishedRates(data: Feed, now: number): FxSnapshot[] {
  const asOf = Number(data.time_last_update_unix) * 1000;
  if (data.base_code !== 'USD' || !Number.isSafeInteger(data.time_last_update_unix) || asOf <= 0 || asOf > now ||
      data.rates?.USD !== 1) return [];
  const rows: FxSnapshot[] = [];
  for (const [to, value] of Object.entries(data.rates)) {
    const direct = { source: 'open.er-api.com', from: 'USD', to, asOf, rate: String(value) };
    if (!Number.isFinite(value) || !validFx(direct)) continue;
    rows.push(direct);
    const divisor = BigInt(direct.rate.replace('.', ''));
    const scale = direct.rate.split('.')[1]?.length ?? 0;
    const n = (10n ** BigInt(12 + scale) + divisor / 2n) / divisor;
    const rate = String(n / 10n ** 12n) + '.' + String(n % 10n ** 12n).padStart(12, '0');
    const inverse = { source: 'open.er-api.com.inverse', from: to, to: 'USD', asOf, rate };
    if (validFx(inverse)) rows.push(inverse);
  }
  return rows;
}

/** Refreshes the search cache and saves only explicitly dated quotes for historical use. */
export async function refreshRates(inputs: ValuationInputs): Promise<void> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const data = await res.json() as Feed;
    if (data.rates) setRates(data.rates);
    const rates = publishedRates(data, Date.now());
    if (rates.length) inputs.record({ rates });
  } catch {
    // A failed refresh must not give a static fallback or previous observation a new timestamp.
  }
}
