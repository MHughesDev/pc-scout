import { compliance, countVerification, providerAges } from './age-breakdown.js';
import { jobOutcomes } from './job-outcomes.js';
import { measureOperations } from './measure-operations.js';
import { physicalUsage, storageSeries } from './footprint.js';
import { readEvidence, storedLifecycle } from './freshness.js';
import { linkQuality, observeDecision } from './link-quality.js';
import { hardwareFields, PART_CATEGORIES } from '@pc-scout/core';
import type { DataHealth, FreshnessPolicy, ProviderHealth } from '@pc-scout/core';
import type { DatabaseSync } from 'node:sqlite';
import { qualityReport } from './quality-report.js';
import type { Snapshot } from './identity.js';
import { healthIncidents } from './health-rules.js';
import { merchantDepth } from './merchant-depth.js';

const day = 86_400_000;
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function histogram() {
  const counts = new Map<string, number>();
  return {
    add(value: string) { counts.set(value, (counts.get(value) ?? 0) + 1); },
    rows() { return [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)); },
  };
}

function providerRow(provider: string): ProviderHealth {
  return { provider, verification: compliance(), listings: 0, verified: 0, linked: 0, recent: 0, categories: Object.create(null),
    uniqueSellers: null, sellerListings: 0, measuredRequests: 0, successfulRequests: null,
    attempts: 0, complete: 0, failed: 0, partial: 0, requests: 0, networkMatches: 0,
    rows: 0, rejected: 0, duplicates: 0, capped: 0, repeats: 0, inconsistent: 0 };
}

/** One consistent SQLite snapshot. Scan each current offer once, never its full JSON history. */
export function dataHealth(db: DatabaseSync, policy: FreshnessPolicy, now: number): DataHealth {
  // Sample files separately so the optional directory walks cannot pin WAL pages.
  const disk = physicalUsage(db);
  db.exec('BEGIN');
  try {
    const total = db.prepare(`SELECT (SELECT count(*) FROM products) AS products,
      (SELECT count(*) FROM offers) AS listings, (SELECT count(*) FROM observations) AS observations,
      (SELECT count(*) FROM offers WHERE last_ms BETWEEN 0 AND ?) AS measured,
      (SELECT count(*) FROM observations WHERE run_id GLOB 'import:*') AS imported,
      page_count * page_size AS bytes, freelist_count * page_size AS free
      FROM pragma_page_count, pragma_page_size, pragma_freelist_count`).get(now)!;
    const result: DataHealth = {
      incidents: healthIncidents(db, now, policy),
      merchants: merchantDepth(db, policy, now),
      asOfMs: now, products: Number(total.products), listings: Number(total.listings),
      observations: Number(total.observations), imported: { listings: 0, observations: Number(total.imported) },
      linked: 0, priced: 0, competing: 0, recent: 0,
      lifecycle: { verified_active: 0, ended: 0, unknown: 0, unavailable: 0, removed: 0, stale: 0 },
      ages: { measured: Number(total.measured), meanMs: null, medianMs: null, p95Ms: null },
      linkQuality: linkQuality(),
      confidence: { low: 0, medium: 0, high: 0 }, providers: [], fields: [], brands: [], regions: [],
      jobOutcomes: jobOutcomes(db, now),
      formats: [], decisions: [], jobs: {}, pastHour: 0, pastDay: 0,
      databaseBytes: Number(total.bytes), freeBytes: Number(total.free),
      footprint: { ...disk, series: storageSeries(db, now) },
      uniqueSellers: null, sellerListings: 0, directStores: 0, successfulRequests: null, measuredRequests: 0,
      savedHour: 0, savedDay: 0, scheduled: {}, due: 0, overdueMs: null, storage: [],
      days: Array.from({ length: 14 }, (_, i) => ({
        date: date(now - (13 - i) * day), products: 0, saved: 0, observations: 0, imported: 0,
      })),
    };
    const start = Date.parse(result.days[0]!.date);
    const bucket = (ms: number) => result.days[Math.floor((ms - start) / day)]!;
    // UTC event dates. Late reports can change these bins. Imports have a separate namespace.
    for (const r of db.prepare(`SELECT observed_ms / 86400000 AS d, run_id GLOB 'import:*' AS imported,
      count(*) AS n, sum(observed_ms > ?) AS h, sum(observed_ms > ?) AS recent
      FROM observations WHERE observed_ms BETWEEN ? AND ? GROUP BY d, imported`)
      .iterate(now - day / 24, now - day, start, now)) {
      const b = bucket(Number(r.d) * day);
      if (r.imported) b.imported = Number(r.n);
      else {
        b.observations = Number(r.n);
        result.pastHour += Number(r.h);
        result.pastDay += Number(r.recent);
      }
    }
    for (const r of db.prepare(`SELECT s.observed_ms FROM observations s JOIN products p
      ON p.created_from=s.id WHERE s.observed_ms BETWEEN ? AND ?`).iterate(start, now)) {
      bucket(Number(r.observed_ms)).products++;
    }
    for (const r of db.prepare('SELECT status, count(*) AS n FROM saved_searches GROUP BY status').iterate()) {
      result.jobs[String(r.status)] = Number(r.n);
    }
    const providers = new Map<string, ProviderHealth>();
    for (const { provider, current: q } of qualityReport(db, 7, now).providers) {
      providers.set(provider, { ...providerRow(provider), attempts: q.attempts, complete: q.successes,
        failed: q.failures, partial: q.partial, requests: q.requests, networkMatches: q.networkMatches,
        rows: q.sourceRows, rejected: q.extractionRejected + q.rejected + q.storageRejected,
        duplicates: q.duplicates, capped: q.capped, repeats: q.repeated, inconsistent: q.unreconciled });
    }
    const ops = measureOperations(db, now, start);
    result.scheduled = ops.scheduled;
    result.due = ops.due;
    result.overdueMs = ops.overdueMs;
    result.storage = ops.storage;
    for (const row of ops.volume) {
      bucket(Number(row.d) * day).saved = Number(row.n);
      result.savedHour += Number(row.h);
      result.savedDay += Number(row.recent);
    }
    for (const row of ops.attempts) {
      const p = providers.get(String(row.provider))!;
      p.measuredRequests = Number(row.n);
      p.successfulRequests = Number(row.ok);
      result.measuredRequests += p.measuredRequests;
      result.successfulRequests = (result.successfulRequests ?? 0) + p.successfulRequests;
    }
    for (const row of ops.sellers) {
      const id = String(row.provider);
      const p = providers.get(id) ?? providerRow(id);
      providers.set(id, p);
      p.uniqueSellers = Number(row.n);
      p.sellerListings = Number(row.measured);
      result.uniqueSellers = (result.uniqueSellers ?? 0) + p.uniqueSellers;
      result.sellerListings += p.sellerListings;
      if (Number(row.direct)) result.directStores++;
    }
    const fields = new Map<string, DataHealth['fields'][number]>(PART_CATEGORIES.map(category => [category, {
      category, listings: 0, counts: Object.fromEntries(Object.keys(hardwareFields(category)).map(k => [k, 0])),
    }]));
    const brands = histogram(), regions = histogram(), decisions = histogram(), formats = histogram();
    const priced = new Map<number, string>();
    const ages = result.ages;
    let seen = 0, mean = 0, middle = 0;
    // Ordered last-seen index supports nearest-rank P95 and the midpoint median without retaining all ages.
    const clocks = providerAges(db, now, policy);
    const current = db.prepare(`SELECT o.id, o.last_ms, o.provider, s.snapshot, d.product_id, d.reason, r.parser_version,
        ${readEvidence}
      FROM offers o JOIN observations s ON s.id=o.latest JOIN runs r ON s.run_id=r.id
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
      LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
      LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider
      ORDER BY o.last_ms DESC, o.id DESC`);
    for (const row of current.iterate()) {
      const s = JSON.parse(String(row.snapshot)) as Snapshot;
      const provider = String(row.provider);
      const source = providers.get(provider) ?? providerRow(provider);
      providers.set(provider, source);
      source.listings++;
      const imported = provider.startsWith('import-');
      if (imported) result.imported.listings++;
      const category = s.kind === 'pc' ? 'pc' : s.category ?? 'unknown';
      source.categories[category] = (source.categories[category] ?? 0) + 1;
      const life = storedLifecycle(s, row, Number(row.last_ms), now, policy);
      countVerification(source.verification, provider, s.listingType, life, policy);
      clocks.observe(source, row);
      result.lifecycle[life.state]++;
      if (life.state === 'verified_active') source.verified++;
      if (!imported && life.evidence !== 'invalid_time' && now - Number(row.started_ms) < life.windowMinutes * 60_000) {
        source.recent++;
        result.recent++;
      }
      const age = now - Number(row.last_ms);
      if (age >= 0 && Number(row.last_ms) >= 0) {
        ++seen;
        mean += (age - mean) / seen;
        if (seen === Math.ceil(ages.measured / 2)) middle = age;
        if (seen === Math.floor(ages.measured / 2) + 1) ages.medianMs = (age + middle) / 2;
        if (seen === Math.ceil(ages.measured * .95)) ages.p95Ms = age;
      }
      if (row.product_id != null) {
        source.linked++;
        result.linked++;
        if (life.state === 'verified_active' && s.listingType === 'fixed' && s.price.amount > 0 &&
            !s.isLot && !s.lotSize && !s.flags?.includes('bundle') && !s.flags?.includes('lot')) {
          const id = Number(row.product_id);
          const prior = priced.get(id);
          if (prior === undefined) priced.set(id, provider);
          else if (prior !== provider && prior !== '') { result.competing++; priced.set(id, ''); }
        }
      }
      const version = observeDecision(result.linkQuality, Number(row.parser_version),
        row.reason == null ? null : String(row.reason), row.product_id != null);
      decisions.add(String(row.reason ?? 'unclassified'));
      formats.add(s.listingType);
      regions.add(/^[A-Z]{2}$/.test(s.region ?? '') ? s.region! : 'Unknown');
      brands.add(s.specs?.brand?.trim().toUpperCase().slice(0, 96) || 'Unknown');
      const group = fields.get(category);
      if (group) {
        group.listings++;
        if (s.specs?.kind === 'part') {
          for (const [key, value] of Object.entries(s.specs.attributes ?? {})) {
            if (Object.hasOwn(group.counts, key) && value != null && value !== '' &&
              !s.specs.attributeConflicts?.includes(key)) group.counts[key]!++;
          }
        }
      }
      for (const entry of Object.values(s.provenance ?? {})) {
        const score = entry.confidence;
        if (Number.isFinite(score) && score >= 0 && score <= 1) {
          const band = score < .5 ? 'low' : score < .9 ? 'medium' : 'high';
          result.confidence[band]++;
          result.linkQuality.observed.fields[band]++;
          version.fields[band]++;
        }
      }
    }
    clocks.finish();
    if (seen) ages.meanMs = mean;
    result.priced = priced.size;
    result.providers = [...providers.values()].sort((a, b) => b.listings - a.listings || a.provider.localeCompare(b.provider));
    result.fields = [...fields.values()];
    result.brands = brands.rows().slice(0, 100);
    result.regions = regions.rows();
    result.decisions = decisions.rows();
    result.formats = formats.rows();
    return result;
  } finally { db.exec('ROLLBACK'); }
}
