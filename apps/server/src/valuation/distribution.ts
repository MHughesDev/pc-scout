/** One comparable price, already converted to the group's target minor units. */
export interface Sample {
  id: string;
  offerId: string;
  observedAt: number;
  amountMinor: number;
  // Ephemeral comparison keys. Only counts and changes leave the evaluator.
  seller?: string;
  link?: string;
  nativeCurrency?: string;
  knownAt?: number;
  eligibleForBacktest?: boolean;
}

export interface Distribution {
  count: number;
  min: number | null;
  p10: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
  max: number | null;
  iqr: number | null;
  excluded: { invalid: number; outside: number; duplicates: number; outliers: number };
  outlierIds: string[];
  confidence: 'none' | 'low' | 'moderate' | 'high';
  factors: string[];
  composition: ReturnType<typeof composition>;
  forecast: ReturnType<typeof backtest>;
  medianIncludingOutliers: number | null;
  depreciation: {
    earlierCount: number;
    laterCount: number;
    earlierMedian: number | null;
    laterMedian: number | null;
    changeMinor: number | null;
    changePercent: number | null;
  };
}

function timestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

function valid(row: Sample): boolean {
  return !!row && typeof row.id === 'string' && !!row.id.trim()
    && typeof row.offerId === 'string' && !!row.offerId.trim() && timestamp(row.observedAt)
    && Number.isSafeInteger(row.amountMinor) && row.amountMinor > 0;
}

// Interpolate at (n - 1) * p, retaining hundredths of a minor unit until display.
// This also keeps fence comparisons exact near Number.MAX_SAFE_INTEGER.
function quantile100(rows: Sample[], percent: number): bigint {
  const position = (rows.length - 1) * percent;
  const left = BigInt(rows[Math.floor(position / 100)]!.amountMinor);
  const right = BigInt(rows[Math.ceil(position / 100)]!.amountMinor);
  return left * 100n + (right - left) * BigInt(position % 100);
}

function percentile(rows: Sample[], percent: number): number | null {
  return rows.length ? Number((quantile100(rows, percent) + 50n) / 100n) : null;
}

/** Repeated polling contributes at most one price per offer in each window. */
function cohort(rows: Sample[]) {
  const latest = new Map<string, Sample>();
  for (const row of rows) {
    const prev = latest.get(row.offerId);
    if (!prev || row.observedAt > prev.observedAt ||
        (row.observedAt === prev.observedAt && row.id > prev.id)) {
      latest.set(row.offerId, row);
    }
  }
  const ordered = [...latest.values()].sort((a, b) => a.amountMinor - b.amountMinor);
  const outlierIds: string[] = [];
  if (ordered.length < 8) return { kept: ordered, outlierIds };
  const q1 = quantile100(ordered, 25);
  const q3 = quantile100(ordered, 75);
  const margin = 3n * (q3 - q1);
  if (!margin) return { kept: ordered, outlierIds };
  const kept = ordered.filter(row => {
    const price = BigInt(row.amountMinor) * 200n;
    if (price >= 2n * q1 - margin && price <= 2n * q3 + margin) return true;
    outlierIds.push(row.id);
    return false;
  });
  return { kept, outlierIds: outlierIds.sort() };
}

function trend(earlier: Sample[], later: Sample[]): Distribution['depreciation'] {
  const earlierMedian = percentile(earlier, 50);
  const laterMedian = percentile(later, 50);
  let changeMinor = null;
  let changePercent = null;
  if (earlier.length >= 3 && later.length >= 3 && earlierMedian !== null && laterMedian !== null) {
    changeMinor = laterMedian - earlierMedian;
    const base = BigInt(earlierMedian);
    const bps = Number((BigInt(Math.abs(changeMinor)) * 10_000n + base / 2n) / base);
    if (Number.isSafeInteger(bps)) changePercent = (changeMinor < 0 && bps ? -bps : bps) / 100;
  }
  return { earlierCount: earlier.length, laterCount: later.length, earlierMedian, laterMedian,
    changeMinor, changePercent };
}

function composition(earlier: Sample[], later: Sample[], retained: Sample[]) {
  const prior = new Map(earlier.map(r => [r.offerId, r]));
  const paired: Sample[] = [], baseline: Sample[] = [];
  for (const row of later) {
    const old = prior.get(row.offerId);
    // Equal unknowns cannot establish continuity for an offer.
    if (!old || !row.seller?.trim() || !row.link?.trim() || !row.nativeCurrency?.trim() ||
        old.nativeCurrency !== row.nativeCurrency || old.seller !== row.seller || old.link !== row.link) continue;
    paired.push(row);
    baseline.push(old);
  }
  const byAmount = (a: Sample, b: Sample) => a.amountMinor - b.amountMinor;
  const movement = trend(baseline.sort(byAmount), paired.sort(byAmount));
  const sellers = (rows: Sample[]) => new Set(rows.flatMap(r => r.seller ? [r.seller] : []));
  const start = sellers(earlier), end = sellers(later);
  const links = new Map<string, number>();
  for (const row of retained) if (row.link) links.set(row.link, (links.get(row.link) ?? 0) + 1);
  return { paired: paired.length, pairedChangeMinor: movement.changeMinor, pairedChangePercent: movement.changePercent,
    sellers: sellers(retained).size, unknownSellers: retained.filter(row => !row.seller).length,
    entered: [...end].filter(id => !start.has(id)).length, exited: [...start].filter(id => !end.has(id)).length,
    possibleMirrorOffers: retained.filter(row => row.link && links.get(row.link)! > 1).length };
}

/** Freeze the early-window median. Hold out first observations of independent
 * sellers, offers and links. Never use late data to trim the training cohort. */
function backtest(rows: Sample[], split: number, through: number) {
  const available = rows.filter(r => r.eligibleForBacktest && r.seller && r.link && r.knownAt !== undefined &&
    timestamp(r.knownAt) && r.knownAt >= r.observedAt && r.knownAt <= through)
    .sort((a, b) => a.observedAt - b.observedAt || a.id.localeCompare(b.id));
  const early = available.filter(r => r.knownAt! < split);
  const seen = (r: Sample) => [r.offerId, r.seller!, r.link!].map((key, i) => i + ':' + key);
  const reserved = new Set(early.flatMap(seen));
  function independent(candidates: Sample[], used: Set<string>) {
    return candidates.filter(r => {
      const keys = seen(r);
      if (keys.some(key => used.has(key))) return false;
      keys.forEach(key => used.add(key));
      return true;
    });
  }
  const train = independent(early.slice().reverse(), new Set());
  const targets = independent(available.filter(r => r.observedAt >= split), reserved);
  const { kept } = cohort(train);
  const enough = kept.length >= 5 && targets.length >= 3;
  const median = percentile(kept, 50);
  const low = percentile(kept, 10), high = percentile(kept, 90);
  const interval = enough && kept.length >= 10 && low !== null && high !== null && low < high;
  const error = targets.reduce((sum, row) => sum + BigInt(Math.abs(row.amountMinor - (median ?? 0))), 0n);
  return {
    cutoff: split, training: kept.length, targets: targets.length, withheld: rows.length - targets.length - kept.length,
    estimateMinor: enough ? median : null,
    meanAbsoluteErrorMinor: enough ? Number((error + BigInt(Math.floor(targets.length / 2))) / BigInt(targets.length)) : null,
    interval: interval ? { low, high, inside: targets.filter(r => r.amountMinor >= low! && r.amountMinor <= high!).length } : null,
  };
}

/** Descriptive evidence grades, not probabilities. The caller supplies a bounded cohort. */
export function distribution(samples: readonly Sample[], from: number, through: number): Distribution {
  if (!timestamp(from) || !timestamp(through) || through < from) throw new RangeError('Invalid valuation window');
  let invalid = 0;
  let outside = 0;
  const observations = new Map<string, Sample>();
  const conflicts = new Set<string>();
  for (const row of samples) {
    if (!valid(row)) { invalid++; continue; }
    if (row.observedAt < from || row.observedAt > through) { outside++; continue; }
    const prev = observations.get(row.id);
    if (prev && (row.amountMinor !== prev.amountMinor || row.offerId !== prev.offerId ||
        row.observedAt !== prev.observedAt || row.link !== prev.link || row.seller !== prev.seller ||
        row.nativeCurrency !== prev.nativeCurrency || row.knownAt !== prev.knownAt ||
        row.eligibleForBacktest !== prev.eligibleForBacktest)) conflicts.add(row.id);
    observations.set(row.id, row);
  }
  // Reject every copy of a conflicting observation, independent of arrival order.
  if (conflicts.size) {
    for (const id of conflicts) observations.delete(id);
    for (const row of samples) {
      if (valid(row) && row.observedAt >= from && row.observedAt <= through && conflicts.has(row.id)) invalid++;
    }
  }
  const rows = [...observations.values()];
  const { kept, outlierIds } = cohort(rows);
  const excludedIds = new Set(outlierIds);
  const all = outlierIds.length
    ? kept.concat(rows.filter(r => excludedIds.has(r.id))).sort((a, b) => a.amountMinor - b.amountMinor)
    : kept;
  const count = kept.length;
  const outliers = outlierIds.length;
  const duplicates = samples.length - invalid - outside - count - outliers;
  const split = from + Math.floor((through - from + 1) / 2);
  const earlier = cohort(rows.filter(row => row.observedAt < split)).kept;
  const later = cohort(rows.filter(row => row.observedAt >= split)).kept;
  const depreciation = trend(earlier, later);
  const p10 = percentile(kept, 10);
  const p25 = percentile(kept, 25);
  const median = percentile(kept, 50);
  const p75 = percentile(kept, 75);
  const p90 = percentile(kept, 90);
  const factors = [count === 1 ? '1 distinct offer' : `${count} distinct offers`];
  let grade = count >= 20 ? 3 : count >= 5 ? 2 : 1;
  if (p90 !== null && p10 !== null && median !== null && p90 - p10 > median / 2) {
    grade--;
    factors.push('P10–P90 exceeds half the median');
  }
  if (count && !kept.some(row => row.observedAt >= split)) {
    grade--;
    factors.push('No retained price in the later half');
  }
  if (invalid || outliers * 10 > count + outliers) {
    grade--;
    factors.push('Invalid evidence or more than 10% outliers');
  }
  return {
    count, min: kept[0]?.amountMinor ?? null, p10, p25, median, p75, p90,
    max: kept[count - 1]?.amountMinor ?? null, iqr: p75 !== null && p25 !== null ? p75 - p25 : null,
    excluded: { invalid, outside, duplicates, outliers }, outlierIds,
    confidence: !count ? 'none' : grade >= 3 ? 'high' : grade === 2 ? 'moderate' : 'low',
    forecast: backtest(rows, split, through), medianIncludingOutliers: percentile(all, 50),
    factors, depreciation, composition: composition(earlier, later, kept),
  };
}
