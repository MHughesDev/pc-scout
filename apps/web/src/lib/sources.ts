export const stateNames = {
  ready: 'Configured', needs_credentials: 'Check credentials', needs_grant: 'Retail permission needed',
  file_only: 'Local files only', fixture_only: 'Demo only', disabled: 'Disabled',
} as const;

export interface SourceRow {
  id: string; name: string; category: string; regions: string[]; guide: string;
  state: keyof typeof stateNames; listingTypes?: string[];
  instructions?: string; missing: string[]; settings: string[];
  retail?: { access: string; verification: string; routes: string[]; route: string | null;
    currency: string; reviewedAt: string | null };
  activity: { attempts: number; requests: number; failures: number; matches: number;
    observed: number; partial: number; cacheHits: number } | null;
}
export interface SourceReport {
  mode: 'fixtures' | 'live'; asOfMs: number; days: number; providers: number;
  liveFetchers: number; configured: number; withMatches: number; rows: SourceRow[];
}
export function sourceRows(rows: SourceRow[], text: string, state: string, region: string) {
  const terms = text.toLowerCase().trim().split(/\s+/);
  return rows.filter(r => {
    if (state === 'matches' ? !r.activity?.matches : state && r.state !== state) return false;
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
  return 'Eligible for compatible queries in live mode. Check the measured results below.';
}
