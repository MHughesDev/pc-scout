import { setRates } from '@pc-scout/core';
import { validFx, type FxSnapshot } from './valuation/cost.js';
import type { ValuationInputs } from './valuation/inputs.js';

interface Feed {
  result?: string;
  provider?: string;
  base_code?: string;
  time_last_update_unix?: number;
  rates?: Record<string, number>;
}

/** Use publication time, never fetch time. Keep the feed quote alongside a dated reciprocal. */
export function publishedRates(data: Feed, now: number): FxSnapshot[] {
  const asOf = Number(data.time_last_update_unix) * 1000;
  if (data.result !== 'success' || data.provider !== 'https://www.exchangerate-api.com' ||
      data.base_code !== 'USD' || !Number.isSafeInteger(data.time_last_update_unix) ||
      !Number.isSafeInteger(asOf) || asOf <= 0 || asOf > now || data.rates?.USD !== 1 ||
      Object.keys(data.rates).length > 300) return [];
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

async function readPublication(response: Response): Promise<Feed> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response');
  try {
    if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      throw new Error('Unexpected response');
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0, text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      if ((bytes += value.byteLength) > 65536) throw new Error('Oversized response');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); }
}

/** Only committed evidence can influence a live comparison. */
export async function refreshRates(inputs: ValuationInputs): Promise<void> {
  try {
    if (!inputs.reserveFxRefresh(Date.now())) return;
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(5000), redirect: 'error', headers: { Accept: 'application/json' },
    });
    const data = await readPublication(res);
    const now = Date.now();
    const rates = publishedRates(data, now);
    if (!rates.length) return;
    inputs.recordPublication(rates, now);
    const saved = inputs.liveFx(now);
    if (saved) setRates(saved.rates);
  } catch {
    // Preserve the previous publication time even on timeout, malformed data or write failure.
  }
}
