import { CollectionQueue } from '../saved/queue.js';
import { SavedSearches } from '../saved/repository.js';
import { nextId } from './local-ids.js';
import { qualityReport } from './quality-report.js';
import { qualityWriter } from './quality.js';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { assessLifecycle, parseFreshnessMinutes } from '@pc-scout/core';
import type { FreshnessPolicy, Listing, ProviderRunStatus } from '@pc-scout/core';
import { openDatabase, transaction } from './database.js';
import { observation } from './observation.js';
import { report, type Comparison } from '../valuation/report.js';
import { ValuationInputs } from '../valuation/inputs.js';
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

export interface PageFilters {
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

/** Single-writer, local inventory. Each completed or failed live search is one atomic unit. */
export class Ledger {
  private readonly db: DatabaseSync;
  readonly queue: CollectionQueue;
  readonly saved: SavedSearches;
  readonly catalog: ProductCatalog;
  readonly valuations: ValuationInputs;
  private readonly sources: ReadonlySet<string>;

  constructor(
    file: string, liveSources: ReadonlySet<string>,
    private readonly freshness: FreshnessPolicy = parseFreshnessMinutes(process.env.PC_SCOUT_FRESHNESS_MINUTES),
  ) {
    this.db = openDatabase(file);
    this.queue = new CollectionQueue(this.db, this);
    this.saved = new SavedSearches(this.db);
    this.sources = new Set(liveSources);
    this.catalog = new ProductCatalog(this.db);
    this.valuations = new ValuationInputs(this.db);
  }

  close(): void { this.db.close(); }

  record(run: CollectionRun, checkpoint?: () => void) {
    const imported = run.mode === 'import' && run.id.startsWith('import:') &&
      run.providers.every(s => s.providerId.startsWith('import-') && !s.quality);
    if (run.mode !== 'live' && !imported) return { status: 'skipped' as const, observed: 0, rejected: 0 };
    const db = this.db;
    return transaction(db, () => {
      // Fencing and the next checkpoint roll back if any inventory write fails.
      checkpoint?.();
      const inserted = db.prepare(`
        INSERT INTO runs(id, started_ms, finished_ms, outcome, kind, parser_version)
        VALUES(?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
      `).run(run.id, run.startedMs, run.finishedMs, run.outcome, run.kind, PARSER_VERSION);
      if (!inserted.changes) return { status: 'replay' as const, observed: 0, rejected: 0 };

      const offer = db.prepare(`
        INSERT INTO offers(id, provider, external_id, first_ms, last_ms) VALUES(${nextId('offers')}, ?, ?, ?, ?)
        ON CONFLICT(provider, external_id) DO UPDATE SET
          first_ms = min(offers.first_ms, excluded.first_ms),
          last_ms = max(offers.last_ms, excluded.last_ms)
        RETURNING id
      `);
      const append = db.prepare(`
        INSERT INTO observations(id, offer_id, run_id, observed_ms, title, kind, category, condition, format, amount, currency, snapshot)
        VALUES(${nextId('observations')}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const advance = db.prepare('UPDATE offers SET latest = ? WHERE id = ? AND last_ms = ?');
      const outcome = db.prepare(`
        INSERT INTO provider_runs(run_id, provider, state, pages, elapsed_ms, normalized, observed, rejected, repeated)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const writeQuality = qualityWriter(db);
      let observed = 0, rejected = 0;
      for (const status of run.providers) {
        const source = status.providerId;
        const listings = run.batches.get(source) ?? [];
        const seen = new Set<string>();
        let bad = 0, repeated = 0;
        for (const listing of listings) {
          if (!this.sources.has(source) || source !== listing.provider.id || listing.kind !== run.kind) {
            bad++;
            continue;
          }
          const normalized = observation(listing);
          if (!normalized) { bad++; continue; }
          if (seen.has(listing.externalId)) { repeated++; continue; }
          const { observedMs, snapshot: s } = normalized;
          const id = offer.get(source, listing.externalId, observedMs, observedMs)!.id!;
          const row = append.run(id, run.id, observedMs, s.title, s.kind, s.category ?? null, s.condition ?? null,
            s.listingType, s.price.amount, s.price.currency, JSON.stringify(s));
          // A late delivery extends history but must never revise a newer product link.
          if (advance.run(row.lastInsertRowid, id, observedMs).changes) {
            this.catalog.observe(Number(id), Number(row.lastInsertRowid), s);
          }
          seen.add(listing.externalId);
        }
        outcome.run(run.id, source, status.state, status.pages, status.elapsedMs, listings.length, seen.size, bad, repeated);
        if (this.sources.has(source)) writeQuality(run.id, status, listings.length);
        observed += seen.size;
        rejected += bad;
      }
      return { status: 'stored' as const, observed, rejected };
    });
  }

  compare(offerId: number, query: Comparison) {
    return report(this.db, this.valuations, this.freshness, offerId, query);
  }

  summary() {
    return this.db.prepare(`
      SELECT (SELECT count(*) FROM offers) AS offers, (SELECT count(*) FROM observations) AS observations,
             (SELECT count(*) FROM runs) AS runs, (SELECT max(finished_ms) FROM runs) AS lastRunMs
    `).get();
  }

  quality(days = 7, asOfMs = Date.now()) {
    return qualityReport(this.db, days, asOfMs);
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

  history(offerId: number, filters: PageFilters = {}, asOfMs = Date.now()) {
    if (!Number.isSafeInteger(offerId) || offerId < 1) throw new RangeError('Invalid offer');
    return this.page(offerId, filters, asOfMs);
  }

  private page(offerId: number | undefined, filters: PageFilters, asOfMs: number) {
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
    if (filters.q) add('instr(lower(s.title), lower(?)) > 0', filters.q.trim());
    const rows = this.db.prepare(`
      SELECT o.id AS offerId, o.provider, o.external_id AS externalId,
             o.first_ms AS firstSeenMs, o.last_ms AS lastSeenMs, s.observed_ms AS observedMs,
             s.id AS observationId, s.run_id AS runId, s.snapshot, o.latest,
             r.started_ms, r.finished_ms, r.outcome, p.state, q.requests, q.cache_hits, q.unreconciled, q.layout_errors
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
        const lifecycle = row.latest === row.observationId ? assessLifecycle(data, {
          observedMs, startedMs: Number(row.started_ms), finishedMs: Number(row.finished_ms),
          completed: row.state === 'done' && row.outcome === 'completed',
          requests: row.requests == null ? null : Number(row.requests),
          cacheHits: row.cache_hits == null ? null : Number(row.cache_hits),
          inconsistent: Boolean(row.unreconciled || row.layout_errors),
        }, asOfMs, this.freshness) : undefined;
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
