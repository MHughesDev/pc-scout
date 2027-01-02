import type { LinkQuality } from './link-quality.js';
import type { OfferLifecycle } from '../lifecycle.js';

export interface ProviderHealth {
  provider: string;
  listings: number;
  verified: number;
  linked: number;
  recent: number;
  verification: VerificationCompliance;
  ageBreakdown?: ProviderAges;
  categories: Record<string, number>;
  attempts: number;
  complete: number;
  failed: number;
  partial: number;
  requests: number;
  networkMatches: number;
  measuredRequests: number;
  successfulRequests: number | null;
  uniqueSellers: number | null;
  sellerListings: number;
  rows: number;
  rejected: number;
  duplicates: number;
  capped: number;
  repeats: number;
  inconsistent: number;
}

export interface MerchantSample {
  productId: number;
  asks: number;
  comparable: number;
  unknown: number;
  sellers: number;
  providers: number;
  independent: number;
  delivered: number;
}

export interface MerchantDepthReport {
  products: number;
  priced: number;
  unpriced: number;
  competingProviders: number;
  independentCompetition: number;
  deliveredCompetition: number | null;
  asks: number;
  direct: number;
  marketplace: number;
  unknown: number;
  withheld: number;
  incompleteDelivery: number | null;
  groups: Record<'zero' | 'one' | 'multiple', { total: number; examples: MerchantSample[] }>;
}

export interface IncidentReport {
  tracking: boolean;
  minimumJobs: number;
  sampleLimit: number;
  providers: {
    provider: string;
    schedule: 'active' | 'paused' | 'invalid';
    cadenceMs: number;
    expectedMs: number | null;
    nextMs: number | null;
    targetMs: number | null;
    measured: number;
    sampled: number;
    lastComplete: number | null;
    status: 'paused' | 'invalid' | 'sparse' | 'quiet' | 'open' | 'resolved';
    signals: {
      reason: 'overdue' | 'failure' | 'layout' | 'empty';
      sinceMs: number;
      support: number;
      resolvedMs: number | null;
      state: 'new' | 'ongoing' | 'resolved';
    }[];
  }[];
}

export interface DataHealth {
  incidents: IncidentReport;
  merchants: MerchantDepthReport;
  asOfMs: number;
  products: number;
  listings: number;
  observations: number;
  imported: { listings: number; observations: number };
  linked: number;
  priced: number;
  competing: number;
  recent: number;
  lifecycle: Record<OfferLifecycle['state'], number>;
  ages: { measured: number; meanMs: number | null; medianMs: number | null; p95Ms: number | null };
  confidence: { low: number; medium: number; high: number };
  linkQuality: LinkQuality;
  fields: { category: string; listings: number; counts: Record<string, number> }[];
  brands: [string, number][];
  regions: [string, number][];
  decisions: [string, number][];
  formats: [string, number][];
  providers: ProviderHealth[];
  days: { date: string; products: number; saved: number; observations: number; imported: number }[];
  pastHour: number;
  pastDay: number;
  jobs: Record<string, number>;
  jobOutcomes: JobReport | null;
  databaseBytes: number;
  footprint: import("./storage-footprint.js").StorageFootprintReport;
  freeBytes: number;
  uniqueSellers: number | null;
  sellerListings: number;
  directStores: number;
  successfulRequests: number | null;
  measuredRequests: number;
  savedHour: number;
  savedDay: number;
  scheduled: Record<string, number>;
  due: number;
  overdueMs: number | null;
  storage: { ms: number; bytes: number }[];
}

/** A configured freshness target is independent of the fallback display window. */
export interface VerificationCompliance {
  eligible: number;
  compliant: number;
  overdue: number;
  inconclusive: number;
  excluded: { file: number; inactive: number; invalidTime: number; noTarget: number };
  targets: Record<number, number>;
}

export interface AgeDistribution {
  measured: number;
  excluded: number;
  meanMs: number | null;
  medianMs: number | null;
  p95Ms: number | null;
}

export interface ProviderAges {
  sampled: number;
  omitted: number;
  historyLimit: number;
  stopped: { time_tie: number; new_series: number; history_limit: number };
  clocks: Record<'observation' | 'publication' | 'collection' | 'verification' |
    'stockSignal' | 'priceChange' | 'stockChange', AgeDistribution>;
}


export type JobCounters = Record<'jobs' | 'leases' | 'renewals' | 'attempts' | 'linked' | 'residual' |
  'deferrals' | 'running' | 'complete' | 'partial' | 'failed' | 'cancelled' | 'deferred' | 'inconclusive' |
  'queued' | 'abandoned' | 'interrupted' | 'expirations' | 'releases' | 'recovered' | 'due' | 'late', number>;

export interface JobReport extends JobCounters {
  claimed: number;
  timed: number;
  p95Ms: number | null;
  lastCompleteMs: number | null;
  rowsHour: number;
  rowsDay: number;
  unmapped: number;
  dueBeforeOpen: number;
}
