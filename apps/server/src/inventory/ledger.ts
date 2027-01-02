import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { timeline } from './timeline.js';
import { readEvidence, storedLifecycle } from './freshness.js';
import { Worker } from 'node:worker_threads';
import { dataHealth } from './data-health.js';
import { Alerts, type AlertContext } from '../alerts/inbox.js';
import { CollectionQueue } from '../saved/queue.js';
import { SavedSearches } from '../saved/repository.js';
import { nextId } from './local-ids.js';
import { sourceActivity } from './source-activity.js';
import { qualityReport } from './quality-report.js';
import { metricsWriter, sellerWriter } from './metrics.js';
import { qualityWriter } from './quality.js';
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import { parseFreshnessMinutes } from '@pc-scout/core';
import type { FreshnessPolicy, Listing, ProviderRunStatus } from '@pc-scout/core';
import { openDatabase, transaction } from './database.js';
import { observation } from './observation.js';
import { report, type Comparison } from '../valuation/report.js';
import { ValuationInputs } from '../valuation/inputs.js';
import { BenchmarkLibrary } from '../benchmarks/library.js';
import { compareBenchmarks, type Request as BenchmarkRequest } from '../benchmarks/report.js';
import { ProductCatalog } from './catalog.js';

export interface CollectionRun {
  id: string;
  mode: 'live' | 'fixtures' | 'import';
  kind: 'pc' | 'part';
  startedMs: number;
  finishedMs: number;
  outcome: 'completed' | 'error';
  providers: ProviderRunStatus[];
  batches: Map<string, Listing[]>;
}

export class RestartPage extends Error {
  constructor() { super('Inventory changed or continuation invalid. Restart pagination.'); }
}

export interface PageFilters {
  consistent?: 1;
  q?: string;
  provider?: string;
  kind?: string;
  category?: string;
  condition?: string;
  format?: string;
  since?: number;
  until?: number;
  before?: string;
  limit?: number;
}

function cursor(before: string): [number, number] {
  if (!/^\d{1,15}:\d{1,16}$/.test(before)) throw new RangeError('Invalid cursor');
  const [time, id] = before.split(':').map(Number);
  if (!Number.isSafeInteger(id) || !id) throw new RangeError('Invalid cursor');
  return [time!, id];
}

const PARSER_VERSION = 4;

function prepareWriter(db: DatabaseSync) {
  const insertRun = db.prepare(`
    INSERT INTO runs(id, started_ms, finished_ms, outcome, kind, parser_version)
    VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
  `);

  // Read the allocation floors once under BEGIN IMMEDIATE, after any checkpoint.
  // Never carry IDs over to a retry, a compaction or another writer's transaction.
  const floors = db.prepare(`SELECT ${nextId('offers')} AS offer, ${nextId('observations')} AS sample`);
  const lookup = db.prepare('SELECT id, last_ms FROM offers WHERE provider = ? AND external_id = ?');
  const insertOffer = db.prepare(`
    INSERT INTO offers(id, provider, external_id, first_ms, last_ms) VALUES(?, ?, ?, ?, ?)
  `);
  const append = db.prepare(`
    INSERT INTO observations(id, offer_id, run_id, observed_ms, title, kind, category, condition, format, amount, currency, snapshot)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const initialize = db.prepare('UPDATE offers SET latest = ?, title_lower = lower(?) WHERE id = ?');
  const advance = db.prepare('UPDATE offers SET latest = ?, last_ms = ?, title_lower = lower(?) WHERE id = ?');
  const extend = db.prepare('UPDATE offers SET first_ms = ? WHERE id = ? AND first_ms > ?');
  const outcome = db.prepare(`
    INSERT INTO provider_runs(run_id, provider, state, pages, elapsed_ms, normalized, observed, rejected, repeated)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const writeQuality = qualityWriter(db);
  return { sellers: sellerWriter(db), metrics: metricsWriter(db), insertRun, floors, lookup, insertOffer, append, initialize, advance, extend, outcome, writeQuality };
}

/** Single-writer, local inventory. Each completed or failed live search is one atomic unit. */
export class Ledger {
  private readonly db: DatabaseSync;
  private readonly writer;
  private readonly changes;
  private readonly cursorKey = randomBytes(32);
  private cachedSummary?: { revision: string; counts: Record<string, SQLOutputValue> };
  readonly alerts: Alerts;
  readonly queue: CollectionQueue;
  readonly saved: SavedSearches;
  readonly catalog: ProductCatalog;
  readonly valuations: ValuationInputs;
  readonly benchmarks: BenchmarkLibrary;
  private readonly sources: ReadonlySet<string>;

  constructor(
    private readonly file: string, liveSources: ReadonlySet<string>,
    private readonly freshness: FreshnessPolicy = parseFreshnessMinutes(process.env.PC_SCOUT_FRESHNESS_MINUTES),
  ) {
    this.db = openDatabase(file);
    this.writer = prepareWriter(this.db);
    this.changes = this.db.prepare('SELECT total_changes() AS local, data_version AS other FROM pragma_data_version');
    this.alerts = new Alerts(this.db, this.freshness);
    this.queue = new CollectionQueue(this.db, this, this.freshness);
    this.saved = new SavedSearches(this.db);
    this.sources = new Set(liveSources);
    this.catalog = new ProductCatalog(this.db);
    this.valuations = new ValuationInputs(this.db);
    this.benchmarks = new BenchmarkLibrary(this.db);
  }

  close(): void { this.db.close(); }

  record(run: CollectionRun, checkpoint?: () => void, alerts?: AlertContext, afterWrite?: () => void) {
    const imported = run.mode === 'import' && run.id.startsWith('import:') &&
      run.providers.every(s => s.providerId.startsWith('import-') && !s.quality);
    if (run.mode !== 'live' && !imported) return { status: 'skipped' as const, observed: 0, rejected: 0 };
    const db = this.db;
    return transaction(db, () => {
      // Fencing and the next checkpoint roll back if any inventory write fails.
      checkpoint?.();
      const { insertRun, floors, lookup, insertOffer, append, initialize, advance, extend, outcome, writeQuality } = this.writer;
      const inserted = insertRun.run(run.id, run.startedMs, run.finishedMs, run.outcome, run.kind, PARSER_VERSION);
      if (!inserted.changes) return { status: 'replay' as const, observed: 0, rejected: 0 };

      const ids = floors.get()!;
      let offerId = Number(ids.offer), sampleId = Number(ids.sample);
      let observed = 0, rejected = 0;
      for (const status of run.providers) {
        const source = status.providerId;
        const listings = run.batches.get(source) ?? [];
        const seen = new Set<string>();
        // Cache attribution is per provider attempt. A mixed page set has no
        // reliable per-offer timestamps, so retain its diagnostics only.
        const replay = Boolean(status.quality?.cacheHits);
        let bad = 0, repeated = 0;
        for (const listing of listings) {
          if (!this.sources.has(source) || source !== listing.provider.id || listing.kind !== run.kind) {
            bad++;
            continue;
          }
          if (replay) { repeated++; continue; }
          const normalized = observation(listing);
          if (!normalized) { bad++; continue; }
          if (seen.has(listing.externalId)) { repeated++; continue; }
          const { observedMs, snapshot: s } = normalized;
          const current = lookup.get(source, listing.externalId);
          const id = current ? Number(current.id) : offerId++;
          const sample = sampleId++;
          if (!Number.isSafeInteger(id) || !Number.isSafeInteger(sample)) throw new RangeError('Inventory ID exhausted');
          if (!current) insertOffer.run(id, source, listing.externalId, observedMs, observedMs);
          append.run(sample, id, run.id, observedMs, s.title, s.kind, s.category ?? null, s.condition ?? null,
            s.listingType, s.price.amount, s.price.currency, JSON.stringify(s));
          // A late delivery extends history but must never revise a newer product link.
          if (current && observedMs < Number(current.last_ms)) {
            extend.run(observedMs, id, observedMs);
          } else {
            if (current) advance.run(sample, observedMs, s.title, id);
            else initialize.run(sample, s.title, id);
            this.writer.sellers(id, source, listing.externalId, s.sellerType, !!current);
            this.catalog.observe(id, sample, s);
          }
          seen.add(listing.externalId);
        }
        outcome.run(run.id, source, status.state, status.pages, status.elapsedMs, listings.length, seen.size, bad, repeated);
        if (this.sources.has(source)) writeQuality(run.id, status, listings.length);
        observed += seen.size;
        rejected += bad;
      }
      this.writer.metrics(run.id, imported ? 'file' : checkpoint ? 'schedule' : 'search');
      if (alerts && run.mode === 'live' && run.outcome === 'completed' && observed) {
        this.alerts.observe(alerts, run.id, run.finishedMs);
      }
      afterWrite?.();
      return { status: 'stored' as const, observed, rejected };
    });
  }

  benchmarkReport(q: BenchmarkRequest, now = Date.now()) {
    return compareBenchmarks(this.db, this.valuations, q, now);
  }

  compare(offerId: number, query: Comparison) {
    return report(this.db, this.valuations, this.freshness, offerId, query);
  }

  summary() {
    // COUNT(*) still walks index pages. Invalidate for writes on this connection
    // and commits from other connections, including maintenance and scheduled runs.
    const stamp = this.changes.get()!;
    const revision = String(stamp.local) + ':' + String(stamp.other);
    if (this.cachedSummary?.revision === revision) return { ...this.cachedSummary.counts };
    const counts = this.db.prepare(`
      SELECT (SELECT count(*) FROM offers) AS offers, (SELECT count(*) FROM observations) AS observations,
             (SELECT count(*) FROM runs) AS runs, (SELECT max(finished_ms) FROM runs) AS lastRunMs
    `).get()!;
    this.cachedSummary = { revision, counts };
    return { ...counts };
  }

  private measuring?: Promise<ReturnType<typeof dataHealth>>;

  /** Coalesce concurrent reads, but never carry a report across refreshes. */
  async measure(now = Date.now()) {
    if (this.file === ':memory:') return dataHealth(this.db, this.freshness, now);
    if (this.measuring) return this.measuring;
    this.measuring = new Promise<ReturnType<typeof dataHealth>>((resolve, reject) => {
      const worker = new Worker(new URL('./measure.mjs', import.meta.url), {
        workerData: { file: this.file, policy: this.freshness, now }, execArgv: [],
      });
      const timeout = setTimeout(() => { void worker.terminate(); }, 120_000);
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => {
        clearTimeout(timeout);
        reject(new Error('Measurement worker exited before sending a report'));
      });
    }).finally(() => { this.measuring = undefined; });
    return this.measuring;
  }

  quality(days = 7, asOfMs = Date.now()) {
    return qualityReport(this.db, days, asOfMs);
  }

  sourceActivity(asOfMs = Date.now()) {
    return sourceActivity(this.db, asOfMs);
  }

  recentRuns(limit = 10) {
    const rows = this.db.prepare(`
      SELECT id, started_ms AS startedMs, finished_ms AS finishedMs, outcome, kind, parser_version AS parserVersion
      FROM runs ORDER BY finished_ms DESC, id DESC LIMIT ?
    `).all(Math.max(1, Math.min(50, limit)));
    const sources = this.db.prepare(`
      SELECT provider, state, pages, elapsed_ms AS elapsedMs, normalized, observed, rejected, repeated
      FROM provider_runs WHERE run_id = ? ORDER BY provider
    `);
    return rows.map(row => ({ ...row, providers: sources.all(row.id!) }));
  }

  inventory(filters: PageFilters = {}, asOfMs = Date.now()) {
    return this.page(undefined, filters, asOfMs);
  }

  timeline(offerId: number, asOfMs = Date.now()) {
    return timeline(this.db, offerId, asOfMs, this.freshness);
  }

  history(offerId: number, filters: PageFilters = {}, asOfMs = Date.now()) {
    if (!Number.isSafeInteger(offerId) || offerId < 1) throw new RangeError('Invalid offer');
    return this.page(offerId, filters, asOfMs);
  }

  private page(offerId: number | undefined, filters: PageFilters, asOfMs: number) {
    const strict = filters.consistent === 1 || filters.before?.startsWith('v1:');
    if (!strict) return this.readPage(offerId, filters, asOfMs);
    // Pin one snapshot for the revision check and page query. No transaction
    // spans an HTTP roundtrip. A changed revision requires the caller to restart.
    this.db.exec('BEGIN');
    try {
      this.db.prepare('SELECT id FROM offers LIMIT 1').get();
      const revision = this.changes.get()!;
      const scope = JSON.stringify([revision.local, revision.other, offerId, filters.provider,
        filters.q, filters.category, filters.condition, filters.kind, filters.format, filters.since, filters.until]);
      const sign = (position: string) => createHmac('sha256', this.cursorKey).update(scope).update(position).digest();
      let before: string | undefined;
      if (filters.before !== undefined) {
        const parts = /^v1:(\d{1,15}:[1-9]\d{0,15}):(\d{1,16}):([0-9a-f]{64})$/.exec(filters.before);
        if (!parts || !timingSafeEqual(Buffer.from(parts[3]!, 'hex'), sign(parts[1] + ':' + parts[2]))) {
          throw new RestartPage();
        }
        before = parts[1];
        // Re-evaluate age at read time even when selection is unchanged.
      }
      const page = this.readPage(offerId, { ...filters, before }, asOfMs);
      if (page.next) {
        const position = page.next + ':' + asOfMs;
        page.next = 'v1:' + position + ':' + sign(position).toString('hex');
      }
      this.db.exec('COMMIT');
      return page;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private readPage(offerId: number | undefined, filters: PageFilters, asOfMs: number) {
    const limit = filters.limit ?? 30;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid limit');
    const history = offerId !== undefined;
    const byTime = history ? 's.observed_ms' : 'o.last_ms';
    const byId = history ? 's.id' : 'o.id';
    const where: string[] = ['1=1'];
    const args: SQLInputValue[] = [];
    const add = (sql: string, ...values: SQLInputValue[]) => { where.push(sql); args.push(...values); };
    if (history) add('s.offer_id = ?', offerId);
    if (filters.before) add('(' + byTime + ', ' + byId + ') < (?, ?)', ...cursor(filters.before));
    if (filters.since !== undefined) add(byTime + ' >= ?', filters.since);
    if (filters.until !== undefined) add(byTime + ' <= ?', filters.until);
    if (filters.provider) add('o.provider = ?', filters.provider);
    if (filters.kind) add('s.kind = ?', filters.kind);
    if (filters.category) add('s.category = ?', filters.category);
    if (filters.condition) add('s.condition = ?', filters.condition);
    if (filters.format) add('s.format = ?', filters.format);
    if (filters.q) {
      const title = history ? 'lower(s.title)' : 'o.title_lower';
      add('instr(' + title + ', lower(?)) > 0', filters.q.trim());
    }
    const rows = this.db.prepare(`
      SELECT o.id AS offerId, o.provider, o.external_id AS externalId,
             o.first_ms AS firstSeenMs, o.last_ms AS lastSeenMs, s.observed_ms AS observedMs,
             s.id AS observationId, s.run_id AS runId, s.snapshot, o.latest,
             ${readEvidence}
      FROM offers o JOIN observations s ON ${history ? 's.offer_id = o.id' : 'o.latest = s.id'}
      JOIN runs r ON r.id = s.run_id
      LEFT JOIN provider_runs p ON p.run_id = s.run_id AND p.provider = o.provider
      LEFT JOIN provider_quality q ON q.run_id = s.run_id AND q.provider = o.provider
      WHERE ${where.join(' AND ')} ORDER BY ${byTime} DESC, ${byId} DESC LIMIT ?
    `).all(...args, limit + 1);
    const last = rows[limit - 1];
    const next = rows.length > limit && last
      ? String(last.observedMs) + ':' + String(history ? last.observationId : last.offerId)
      : null;
    return {
      items: rows.slice(0, limit).map(row => {
        const data = JSON.parse(String(row.snapshot)) as NonNullable<ReturnType<typeof observation>>['snapshot'];
        const observedMs = Number(row.observedMs);
        // Older history entries retain their source signals without suggesting current availability.
        const lifecycle = row.latest === row.observationId ? storedLifecycle(data, row, observedMs, asOfMs, this.freshness) : undefined;
        return {
          offerId: Number(row.offerId), provider: String(row.provider), externalId: String(row.externalId),
          firstSeenMs: Number(row.firstSeenMs), lastSeenMs: Number(row.lastSeenMs), observedMs,
          observationId: Number(row.observationId), runId: String(row.runId), data, lifecycle,
        };
      }),
      next,
    };
  }
}
