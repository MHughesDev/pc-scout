export interface QualitySummary {
  funnel?: {
    completeNetwork: number; httpMeasured: number; httpOk: number | null;
    retries: number | null; retrySupport: number; cacheHolds: number; storageRepeats: number;
    displaySupport: number; uniqueIds: number | null; duplicateIds: number | null;
    visibleRows: number | null; groupedMembers: number | null; omittedByLimit: number | null;
    extractionGap: number; normalizationGap: number; storageGap: number; displayGap: number | null;
  };
  attempts: number;
  successes: number;
  failures: number;
  partial: number;
  empty: number;
  usableRuns: number;
  requests: number;
  cacheHits: number;
  pages: number;
  sourceRows: number;
  extractionRejected: number;
  duplicates: number;
  capped: number;
  rawReceived: number;
  rejected: number;
  normalized: number;
  unavailable: number;
  postFiltered: number;
  matched: number;
  observed: number;
  storageRejected: number;
  repeated: number;
  layoutErrors: number;
  unreconciled: number;
  reasons: Record<string, number>;
}

export interface SourceReport {
  notices?: number | null;
  provider: string;
  lastUsableMs: number | null;
  lastSuccessMs: number | null;
  current: QualitySummary;
  previous: QualitySummary;
}

export interface QualityReport {
  days: number;
  asOfMs: number;
  providers: SourceReport[];
}

export function attemptRate(count: number, attempts: number) {
  if (!attempts) return 'No attempts';
  const rounded = Math.round(100 * count / attempts);
  const percent = rounded === 0 && count > 0 ? '<1' : rounded === 100 && count < attempts ? '>99' : rounded;
  return count.toLocaleString() + '/' + attempts.toLocaleString() + ' (' + percent + '%)';
}

type Sample = Pick<QualitySummary, 'attempts' | 'usableRuns'>;

/** Compare rates, since equal time windows can contain different numbers of attempts. */
export function usableTrend(current: Sample, previous: Sample) {
  if (!current.attempts || !previous.attempts) return 'No comparison';
  const delta = 100 * (current.usableRuns / current.attempts - previous.usableRuns / previous.attempts);
  if (!delta) return 'Unchanged';
  const magnitude = Math.round(10 * Math.abs(delta)) / 10 || '<0.1';
  return (delta > 0 ? 'Up ' : 'Down ') + magnitude + ' pp';
}
