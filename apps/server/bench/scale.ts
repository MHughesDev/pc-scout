import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { normalizeListing } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

// No provider registry, configured DB, credentials, network or raw user data.
// 500 distinct listings per commit. Revisit each cohort ten times, then
// introduce a new cohort so both history depth and working set are exercised.
const batch = 500;
// A deterministic event date is useful for ordinary rehearsals. Align the
// optional full health exercise with write time to exercise both timelines.
const start = process.env.PC_SCOUT_BENCH_WINDOW === '1' ? Date.now() - 2 * 86_400_000 : Date.UTC(2026, 0, 1);
const sources = new Set(Array.from({ length: 5 }, (_, i) => 'synthetic-' + i));
const templates = [...sources].map(id => normalizeListing({
  title: 'DDR5 32GB (2x16GB) desktop memory', category: 'memory',
  price: 150, externalId: 'template', url: 'https://store.merchant.org/kit',
}, { provider: { id, name: id, tier: 'T1' }, kind: 'part' })!);

function makeRun(n: number): CollectionRun {
  const template = templates[Math.floor(n / 10) % templates.length]!;
  const providerId = template.provider.id;
  const ms = start + n * 60_000;
  const fetchedAt = new Date(ms).toISOString();
  const rows = Array.from({ length: batch }, (_, i) => {
    const externalId = 'kit-' + (Math.floor(n / 10) * batch + i);
    return {
      ...template, externalId, id: providerId + ':' + externalId, fetchedAt,
      url: template.url + '/' + externalId, title: template.title + ' ' + externalId,
      price: { ...template.price, amount: 100 + (i + n) % 50 },
    };
  });
  return {
    mode: 'live', kind: 'part', startedMs: ms, finishedMs: ms + 1, outcome: 'completed',
    id: 'run-' + n, batches: new Map([[providerId, rows]]), providers: [{
      providerId, name: providerId, tier: 'T1', cost: 'free_open', state: 'done',
      elapsedMs: 1, kept: batch, postFiltered: 0, rawReceived: batch, rejected: 0, fetched: batch, pages: 5,
      quality: {
        requests: 0, cacheHits: 0, sourceRows: batch, duplicates: 0, extractionRejected: 0,
        capped: 0, unavailable: 0, layoutErrors: 0, reasons: {},
      },
    }],
  };
}

function elapsed(fn: () => unknown) {
  const t = performance.now();
  fn();
  return performance.now() - t;
}
function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (p: number) => Number(sorted[Math.ceil(p * sorted.length) - 1]!.toFixed(3));
  return { p50: pct(.5), p95: pct(.95) };
}
function read(fn: () => unknown) {
  fn();
  return percentiles(Array.from({ length: 21 }, () => elapsed(fn)));
}

async function measure(file: string, target: number) {
  const ledger = new Ledger(file, sources);
  const times: number[] = [];
  let peakRss = 0;
  try {
    for (let n = 0; n < target / batch; n++) {
      const run = makeRun(n);
      times.push(elapsed(() => assert.equal(ledger.record(run).observed, batch)));
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
    }
    assert.equal(ledger.record(makeRun(0)).status, 'replay');
  } finally { ledger.close(); }
  const bytes = statSync(file).size;
  const reopened = new Ledger(file, sources);
  try {
    assert.equal(reopened.summary()!.observations, target);
    assert.equal(reopened.summary()!.offers, target / 10);
    assert.equal(reopened.history(1).items.length, 10);
    // Optional because the CI comparison also runs this file against the pre-dashboard ledger.
    if (process.env.PC_SCOUT_BENCH_HEALTH === '1' && 'measure' in reopened) {
      const begun = performance.now();
      const realistic = process.env.PC_SCOUT_BENCH_WINDOW === '1';
      const health = await reopened.measure(realistic ? Date.now() : start + 86_400_000 * 10);
      if (realistic) assert.equal(health.days.reduce((n, row) => n + row.saved, 0), target);
      assert.equal(health.observations, target);
      assert.equal(health.listings, target / 10);
      assert.equal(health.fields.find(f => f.category === 'memory')!.listings, target / 10);
      assert.equal(health.lifecycle.verified_active, 0);
      console.log(JSON.stringify({ measurementMs: performance.now() - begun, target,
        databaseBytes: health.databaseBytes, healthBytes: Buffer.byteLength(JSON.stringify(health)) }));
    }
    const first = reopened.inventory();
    assert.equal(first.items.length, 30);
    const next = () => reopened.inventory({ before: first.next! });
    assert.equal(next().items[0]!.offerId, target / 10 - 30);
    assert.equal(reopened.inventory({ q: 'no such model' }).items.length, 0);
    const writes = times.reduce((a, b) => a + b, 0);
    console.log(JSON.stringify({
      target, bytes, peakRss, writerRowsPerSecond: Math.round(target * 1000 / writes),
      batchMs: percentiles(times), pageMs: read(next), historyMs: read(() => reopened.history(1)),
      missingTitleMs: read(() => reopened.inventory({ q: 'no such model' })),
      summaryMs: read(() => reopened.summary()),
    }));
    if (process.env.PC_SCOUT_BENCH_COMPARE === '1') {
      // Pair reads on exactly the same rows and connection. The independent
      // writer modifies only this disposable database after ingestion timings.
      const connection = new DatabaseSync(file);
      const snapshot = new DatabaseSync(file, { readOnly: true });
      try {
        const select = () => reopened.inventory({ q: 'no such model' });
        const plan = () => connection.prepare(`EXPLAIN QUERY PLAN SELECT o.latest FROM offers o
          WHERE instr(o.title_lower, lower(?)) > 0 ORDER BY last_ms DESC, id DESC LIMIT 31`)
          .all('no such model').map(row => row.detail);
        const probe = () => ({ plan: plan(), missMs: read(select), pageMs: read(next) });
        connection.exec('BEGIN IMMEDIATE; DROP INDEX offers_seen; CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC); COMMIT');
        const oldIndex = probe();
        const migrationMs = elapsed(() => connection.exec(`BEGIN IMMEDIATE; DROP INDEX offers_seen;
          CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC, title_lower); COMMIT`));
        const newIndex = probe();
        const count = snapshot.prepare('SELECT count(*) AS n FROM observations');
        snapshot.exec('BEGIN');
        assert.equal(count.get()!.n, target);
        const writeBehindReaderMs = elapsed(() => assert.equal(reopened.record(makeRun(target / batch)).observed, batch));
        assert.equal(count.get()!.n, target);
        snapshot.exec('COMMIT');
        assert.equal(count.get()!.n, target + batch);
        console.log(JSON.stringify({ target, oldIndex, newIndex, migrationMs, writeBehindReaderMs,
          bytesPerObservation: bytes / target, postCommitRows: target + batch }));
      } finally { snapshot.close(); connection.close(); }
    }
  } finally { reopened.close(); }

  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON');
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    const plan = db.prepare('EXPLAIN QUERY PLAN DELETE FROM observations WHERE id = ?').all(501);
    // Unpinned, superseded observations. Roll back every sample, even in this private scratch DB.
    const remove = db.prepare('DELETE FROM observations WHERE id BETWEEN 501 AND 600');
    const removalMs = read(() => {
      db.exec('BEGIN IMMEDIATE');
      try { assert.equal(remove.run().changes, 100); }
      finally { db.exec('ROLLBACK'); }
    });
    console.log(JSON.stringify({ target, removalMs, plan: plan.map(row => row.detail) }));
  } finally { db.close(); }
}

const sizes = [10_000, 100_000, 1_000_000];
const max = Number(process.argv[2] ?? 100_000);
if (!sizes.includes(max)) throw new RangeError('Use 10000, 100000 or 1000000 observations');
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, batch }));
for (const target of sizes.filter(size => size <= max)) {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-scale-'));
  try { await measure(join(root, 'bench.sqlite'), target); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
