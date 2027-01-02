import type { AgeDistribution, FreshnessPolicy, OfferLifecycle, ProviderAges, ProviderHealth, VerificationCompliance } from '@pc-scout/core';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { timeline } from './timeline.js';

export function compliance(): VerificationCompliance {
  return {
    eligible: 0, compliant: 0, overdue: 0, inconclusive: 0,
    excluded: { file: 0, inactive: 0, invalidTime: 0, noTarget: 0 }, targets: {},
  };
}

/** One current listing. Reuse the exact market, window, deadline and stock
 * decision evaluated by Inventory, but never infer an operator target from
 * the default display timeout. An inconclusive read stays in the denominator. */
export function countVerification(result: VerificationCompliance, provider: string,
  format: string, life: OfferLifecycle, policy: FreshnessPolicy) {
  if (provider.startsWith('import-')) result.excluded.file++;
  else if (life.evidence === 'invalid_time') result.excluded.invalidTime++;
  else if (format === 'wanted' || life.state === 'ended' || life.state === 'removed' ||
           life.state === 'unavailable') result.excluded.inactive++;
  else if (!policy.has('@' + provider.toLowerCase()) && !policy.has(life.region) && !policy.has('*')) {
    result.excluded.noTarget++;
  } else {
    result.eligible++;
    result.targets[life.windowMinutes] = (result.targets[life.windowMinutes] ?? 0) + 1;
    if (life.state === 'verified_active') result.compliant++;
    else if (life.state === 'stale') result.overdue++;
    else result.inconclusive++;
  }
}


const historyLimit = 32;
export const ageSampleLimit = 128;
const allSourcesLimit = 8192;

export function ageDistribution(ages: number[], population: number): AgeDistribution {
  const n = ages.length;
  if (!n) return { measured: 0, excluded: population, meanMs: null, medianMs: null, p95Ms: null };
  ages.sort((a, b) => a - b);
  return {
    measured: n, excluded: population - n,
    meanMs: ages.reduce((sum, t) => sum + t, 0) / n,
    medianMs: (ages[Math.floor((n - 1) / 2)]! + ages[Math.floor(n / 2)]!) / 2,
    p95Ms: ages[Math.ceil(n * 0.95) - 1]!,
  };
}

type Axis = keyof ProviderAges['clocks'];
type Sample = {
  sampled: number;
  stopped: ProviderAges['stopped'];
  ages: Record<Axis, number[]>;
};

/** Inspect only the newest listing IDs per source in the health scan (last_ms
 * DESC, id DESC). Exact target counts always use the full scan. Preserve the
 * same PC-48 identity, tie and run checks as the shopper's listing timeline. */
export function providerAges(db: DatabaseSync, now: number, policy: FreshnessPolicy) {
  const samples = new Map<ProviderHealth, Sample>();
  let remaining = allSourcesLimit;
  return {
    observe(provider: ProviderHealth, row: Record<string, SQLOutputValue>) {
      let sample = samples.get(provider);
      if (!sample) {
        sample = { sampled: 0, stopped: { time_tie: 0, new_series: 0, history_limit: 0 },
          ages: { observation: [], publication: [], collection: [], verification: [],
            stockSignal: [], priceChange: [], stockChange: [] } };
        samples.set(provider, sample);
      }
      if (!remaining || sample.sampled >= ageSampleLimit) return;
      remaining--;
      sample.sampled++;
      const series = timeline(db, Number(row.id), now, policy, historyLimit);
      if (!series) return;
      if (series.boundary) sample.stopped[series.boundary]++;
      const put = (axis: Axis, ms: number | null) => {
        if (ms !== null && Number.isSafeInteger(ms) && ms >= 0 && ms <= now) sample.ages[axis].push(now - ms);
      };
      put('observation', series.capturedMs);
      put('publication', series.publishedMs);
      if (provider.provider.startsWith('import-')) return;
      const start = Number(row.started_ms), finish = Number(row.finished_ms);
      if (series.capturedMs !== null && start >= 0 && start <= series.capturedMs && series.capturedMs <= finish) {
        put('collection', finish);
      }
      put('verification', series.lastVerifiedMs);
      put('stockSignal', series.lastStockSignalMs);
      put('stockChange', series.availabilityChangedMs);
      const changes = Object.values(series.priceChangedMs).filter(t => t !== null);
      if (changes.length) put('priceChange', Math.max(...changes));
    },
    finish() {
      for (const [provider, { sampled, stopped, ages }] of samples) {
        const clocks = {} as ProviderAges['clocks'];
        for (const axis of Object.keys(ages) as Axis[]) clocks[axis] = ageDistribution(ages[axis], sampled);
        provider.ageBreakdown = { sampled, omitted: provider.listings - sampled, historyLimit, stopped, clocks };
      }
    },
  };
}
