import { setRates } from '@pc-scout/core';

/** Refreshes FX rates from a free, no-key public endpoint on boot. Never blocks startup. */
export async function refreshRates(): Promise<void> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const data = (await res.json()) as { rates?: Record<string, number> };
    if (data.rates) setRates(data.rates);
  } catch {
    // Static fallback table in @pc-scout/core covers this silently.
  }
}
