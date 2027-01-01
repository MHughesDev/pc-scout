import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PART_CATEGORIES, targetedKeyword, type OfferLifecycle, type PartQuery, type Provider } from '@pc-scout/core';
import { runSearch } from '@pc-scout/engine';
import {
  defaultRegistry, littleBirdTrial, providerReadiness, ProviderRegistry, retailProvider, retailStatus,
  scoutMode, withRequestGuard,
} from '@pc-scout/providers';
import { collectRun } from './inventory/collect.js';
import { Ledger } from './inventory/ledger.js';

const limits = { 'littlebird-au': 12, bestbuy: 6, 'ebay-us': 6, 'gsa-auctions': 1 } as const;
type Source = keyof typeof limits;
const budgetMs = 20_000;
const rowLimit = 50;

function selection(args: string[]) {
  const flags = new Map<string, string>();
  for (const arg of args) {
    const match = /^--(provider|query|category)=(.+)$/.exec(arg);
    if (!match && arg !== '--run' && arg !== '--approved-free-access') return;
    const key = match?.[1] ?? arg.slice(2);
    if (flags.has(key)) return;
    flags.set(key, match?.[2] ?? '');
  }
  const term = flags.get('query');
  const source = flags.get('provider') as Source;
  const category = PART_CATEGORIES.find(id => id === flags.get('category'));
  if (!category || !Object.hasOwn(limits, source) || !targetedKeyword(term) ||
    term.length > 64 || term !== term.trim() || term.includes('..')) return;
  const au = source === 'littlebird-au';
  const query: PartQuery = {
    mode: 'part', category, q: term, titleOnly: true, exactPhrase: true,
    currency: au ? 'AUD' : 'USD', regions: [au ? 'AU' : 'US'],
    includeProviders: [source], maxProviders: 1, limit: rowLimit, perProviderLimit: rowLimit,
    groupDuplicates: false, budgetMs,
  };
  return { source, query, run: flags.has('run'), approved: au || flags.has('approved-free-access') };
}

function eligible(provider: Provider) {
  const d = provider.definition;
  return ['free_open', 'free_key', 'free_quota'].includes(d.cost) && d.credentials?.free !== false;
}

function access(source: Source, approved: boolean, provider?: Provider) {
  if (scoutMode() !== 'live') return 'live_mode_required';
  if (!approved) return 'free_access_approval_required';
  if (process.env.PC_SCOUT_ARCHIVE_WITNESS) return 'archive_environment';
  if (!provider || provider.definition.id !== source || !eligible(provider)) return 'source_refused';
  if (source === 'bestbuy' && retailStatus(source).access !== 'approved') return 'needs_grant';
  return providerReadiness(provider);
}

function inspect(file: string, source: Source, id: string, matches: Set<string>) {
  const ledger = new Ledger(file, new Set([source]));
  try {
    const at = Date.now();
    const report = ledger.quality(1, at).providers.find(p => p.provider === source)?.current;
    const activity = ledger.sourceActivity(at).measurements.get(source);
    const counts = ledger.summary();
    const page = ledger.inventory({ provider: source, limit: rowLimit }, at);
    if (!report || !activity || page.next || counts.runs !== 1 || counts.offers !== page.items.length ||
      counts.observations !== report.observed || page.items.length !== report.observed ||
      page.items.some(row => row.runId !== id || !row.lifecycle)) throw Error('Trial reconciliation failed');
    const lifecycle: Record<OfferLifecycle['state'], number> = {
      verified_active: 0, unavailable: 0, removed: 0, ended: 0, stale: 0, unknown: 0,
    };
    let matchedReopened = 0, matchedVerified = 0, identified = 0, bids = 0, fixedAsks = 0;
    for (const item of page.items) {
      const state = item.lifecycle!.state;
      lifecycle[state]++;
      if (matches.has(item.externalId)) {
        matchedReopened++;
        if (state === 'verified_active') matchedVerified++;
      }
      if (Object.values(item.data.identifiers ?? {}).some(Boolean)) identified++;
      if (item.data.currentBid) bids++;
      if (item.data.listingType === 'fixed') fixedAsks++;
    }
    return {
      outcome: activity.lastOutcome, checkedAt: at, quality: report, lifecycle,
      reopened: page.items.length, matchedReopened, matchedVerified, identified, bids, fixedAsks,
    };
  } finally { ledger.close(); }
}

/** The temporary ledger exercises the real write, migrations, query and reopen path.
 * No registered search, operator database, external report or provider fallback. */
export async function marketTrial(args: string[], signal?: AbortSignal) {
  const input = selection(args);
  if (!input) return { state: 'invalid_arguments' as const, requests: 0 };
  const { source, approved, query } = input;
  const provider = source === 'littlebird-au' ? littleBirdTrial()
    : source === 'bestbuy' ? retailProvider(source) : defaultRegistry.get(source);
  const readiness = access(source, approved, provider);
  const base = { source, category: query.category, currency: query.currency, requestLimit: limits[source] };
  if (!provider || readiness !== 'ready' || !provider.supports(query) || signal?.aborted) {
    const reason = signal?.aborted ? 'cancelled' : readiness === 'ready' ? 'unsupported_query' : readiness;
    return { ...base, state: 'blocked' as const, reason, requests: 0 };
  }
  if (!input.run) return { ...base, state: 'ready' as const, requests: 0 };
  const id = randomUUID();
  const matches = new Set<string>();
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-market-trial-'));
  const file = join(dir, 'trial.sqlite');
  let requests = 0, denied = 0, retryAfterMs = 0;
  const stop = new AbortController();
  const deadline = AbortSignal.timeout(budgetMs);
  const active = AbortSignal.any(signal ? [signal, deadline, stop.signal] : [deadline, stop.signal]);
  const reserve = () => {
    if (active.aborted || requests >= limits[source] || retryAfterMs || access(source, approved, provider) !== 'ready') {
      denied++;
      throw Error('Trial paused');
    }
    requests++;
  };
  try {
    chmodSync(dir, 0o700);
    const ledger = new Ledger(file, new Set([source]));
    let successfulRequests: number | null = null;
    try {
      const collect = collectRun(ledger, { id, kind: 'part', mode: 'live', startedMs: Date.now() },
        () => { throw Error('Trial write failed'); });
      await withRequestGuard(reserve, () => runSearch({
        searchId: id, query, budgetMs, maxConcurrent: 1, signal: active,
        registry: new ProviderRegistry([provider]),
        onEvent(event) {
          if (event.type === 'results.snapshot') {
            for (const row of event.rows) if ('externalId' in row && row.provider.id === source) matches.add(row.externalId);
          }
          if (event.type === 'search.completed') {
            const status = event.stats.byProvider[0];
            if (!status?.quality || status.providerId !== source) throw Error('No trial evidence');
            successfulRequests = status.quality.successfulRequests ?? null;
            // A partially salvaged response cannot confirm stock when a later
            // page was denied, unmetered or interrupted.
            if (denied || retryAfterMs || active.aborted || requests !== status.quality.requests ||
              !successfulRequests) {
              return collect({ ...event, stats: { ...event.stats, byProvider: [{ ...status, truncated: true }] } });
            }
          }
          collect(event);
        },
      }), ms => { retryAfterMs = Math.max(retryAfterMs, Math.ceil(ms)); });
    } finally { stop.abort(); ledger.close(); }
    return { ...base, state: 'measured' as const, requests, successfulRequests,
      denied, retryAfterMs: retryAfterMs || null, ...inspect(file, source, id, matches), retained: 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
