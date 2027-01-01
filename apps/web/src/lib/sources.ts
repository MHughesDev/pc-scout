export const stateNames = {
  ready: 'Configured', needs_credentials: 'Check credentials', needs_grant: 'Retail permission needed',
  file_only: 'Local files only', fixture_only: 'Demo only', disabled: 'Disabled',
} as const;

// Labels explain the most recent measured attempt. Only currently eligible
// adapters get advice to make another live search.
export const outcomes = {
  matched: ['Network match', 'Verify availability and price with the seller before relying on this result.'],
  cached: ['Cached response', 'Wait for cached pages to expire before checking again. Mixed reads also skip storage.'],
  partial: ['Partial scan', 'A limit or interruption cut the scan short. Narrow the search within the approved scope.'],
  empty: ['Empty read', 'No source rows were returned. Check the region and supported product types.'],
  layout: ['Unreadable response', 'Review layout errors under Inventory → Source quality before collecting again.'],
  timeout: ['Timed out', 'Try one compatible source after its cooldown. Use a smaller search.'],
  rate_limited: ['Rate limited', 'Respect the cooldown and reduce collection frequency.'],
  credentials: ['Access failed', 'Verify credential scope and permissions with the source.'],
  failed: ['Run failed', 'Check local connectivity and source status before retrying.'],
  inconsistent: ['Counts disagree', 'Review unreconciled counts under Inventory → Source quality.'],
  offline: ['No measured request', 'Check the selected route. A local file cannot establish a network match.'],
  rejected: ['Rows excluded', 'Check extraction, normalization and storage rejections under Inventory → Source quality.'],
  unavailable: ['All unavailable', 'Only unavailable listings were returned. Check a different model.'],
  filtered: ['No filter match', 'Review supported filters and check the region, condition and price limits.'],
} as const;

export interface SourceRow {
  id: string; name: string; category: string; regions: string[]; guide: string;
  state: keyof typeof stateNames; listingTypes?: string[];
  instructions?: string; missing: string[]; settings: string[];
  retail?: { access: string; verification: string; routes: string[]; route: string | null;
    currency: string; reviewedAt: string | null };
  activity: { attempts: number; requests: number; failures: number; matches: number;
    observed: number; partial: number; cacheHits: number; cached: number; empty: number;
    lastAttemptMs: number; lastNetworkMatchMs: number | null; lastOutcome: keyof typeof outcomes;
    lastPartial: boolean; lastCached: boolean } | null;
}
export interface SourceReport {
  mode: 'fixtures' | 'live'; asOfMs: number; days: number; providers: number;
  lookbackDays: number; attemptLimit: number; limited: boolean;
  liveFetchers: number; configured: number; withMatches: number; rows: SourceRow[];
}

const day = 86_400_000;
export function matchAge(activity: SourceRow['activity'], asOfMs: number) {
  if (!activity) return 'unmeasured';
  if (activity.lastNetworkMatchMs === null) return 'missing';
  return asOfMs - activity.lastNetworkMatchMs >= day ? 'stale' : 'recent';
}

export function ageLabel(ms: number, asOfMs: number) {
  const elapsed = asOfMs - ms;
  if (elapsed < 60_000) return 'under 1 min ago';
  if (elapsed < 3_600_000) return Math.floor(elapsed / 60_000) + ' min ago';
  if (elapsed < day) return Math.floor(elapsed / 3_600_000) + ' h ago';
  return Math.floor(elapsed / day) + ' d ago';
}

export function sourceRows(rows: SourceRow[], text: string, state: string, region: string, evidence: string, asOfMs: number) {
  const terms = text.toLowerCase().trim().split(/\s+/);
  return rows.filter(r => {
    if (state && r.state !== state) return false;
    if (evidence === 'matches') {
      if (!r.activity?.matches) return false;
    } else if (evidence === 'miss') {
      if (!r.activity || r.activity.lastOutcome === 'matched') return false;
    } else if (evidence && matchAge(r.activity, asOfMs) !== evidence) return false;
    if (region && !r.regions.includes(region) && !r.regions.includes('*')) return false;
    const fields = [r.name, r.id, r.category, ...r.settings, ...(r.retail?.routes ?? [])].join(' ').toLowerCase();
    return terms.every(t => fields.includes(t));
  }).sort((a,b) => (b.activity?.matches ?? 0) - (a.activity?.matches ?? 0) ||
    Number(b.state === 'ready') - Number(a.state === 'ready') || a.name.localeCompare(b.name));
}

export function nextStep(r: SourceRow) {
  if (r.state === 'needs_grant') {
    return 'Retail access is ' + r.retail?.access + '. Confirm collection and retention rights before configuring PC_SCOUT_RETAIL_ROUTES.';
  }
  if (r.state === 'file_only') return 'Use an authorized export. Online collection is disabled.';
  if (r.state === 'disabled') return r.instructions ?? 'No permitted adapter enabled.';
  if (r.state === 'fixture_only') return 'This entry supplies simulated examples only.';
  if (r.state === 'needs_credentials') return r.missing.length
    ? 'Missing settings · ' + r.missing.join(', ') : 'Check the credential format and scope of approval.';
  if (r.id === 'mercadolibre-ar') return 'Argentina only. Access for unauthenticated requests is unverified.';
  return 'Eligible for compatible queries in live mode.';
}
