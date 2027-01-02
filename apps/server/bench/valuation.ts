import assert from 'node:assert/strict';
import { parseFreshnessMinutes } from '@pc-scout/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run, sources } from '../test/valuation-fixture.js';

const folder = mkdtempSync(join(tmpdir(), 'pc136-bench-'));
const path = join(folder, 'generated.sqlite');
const ledger = new Ledger(path, sources);
const raw = openDatabase(path);
const n = Number(process.argv[2] ?? 100000);
const repeats = Number(process.argv[3] ?? 3);
try {
  assert(n >= 200 && n <= 100000 && n % 200 === 0 && Number.isInteger(repeats) && repeats >= 1 && repeats <= 20);
  for (let i = 0; i < 200; i++) ledger.record(run('base-' + i, { price: 100 + i }));
  // Every poll repeats each independent offer at its own original price.
  // No synthetic verification evidence or settlement is supplied.
  raw.exec(`BEGIN;
    WITH RECURSIVE p(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM p WHERE i<${n / 200 - 1})
    INSERT INTO runs SELECT 'p-'||i,${at}+i,${at}+i+1,'completed','part',4 FROM p WHERE i<${n / 200};
    INSERT INTO observations(offer_id,run_id,observed_ms,title,kind,category,condition,format,amount,currency,snapshot)
      SELECT s.offer_id, r.id, r.started_ms, s.title,s.kind,s.category,s.condition,s.format,s.amount,s.currency,s.snapshot
      FROM observations s CROSS JOIN runs r WHERE r.id LIKE 'p-%' AND s.id <= 200;
    UPDATE offers SET latest=(SELECT id FROM observations WHERE offer_id=offers.id ORDER BY observed_ms DESC,id DESC LIMIT 1),
      last_ms=${at + n / 200 - 1};
    COMMIT`);
  const plan = raw.prepare(`EXPLAIN QUERY PLAN SELECT s.id FROM product_decisions d JOIN offers o ON d.offer_id=o.id
    JOIN observations s ON s.offer_id=o.id WHERE d.active=1 AND d.product_id=? AND s.observed_ms BETWEEN ? AND ?`)
    .all(1, at, at + n).map(row => row.detail);
  const query = { from: at, through: at + n / 200, currency: 'USD', destination: 'US-MO', quantity: 1 };
  // Optional local comparison against a fixed historical source file. See
  // docs/PC-136.md for extraction and cleanup. No archive or network needed.
  const original = process.argv[4] === '--original'
    ? (await import(new URL('../src/valuation/pc136-original.ts', import.meta.url).href)).report : null;
  const policy = parseFreshnessMinutes(process.env.PC_SCOUT_FRESHNESS_MINUTES);
  const samples: number[] = [];
  let replay: string | undefined;
  for (let i = 0; i < repeats; i++) {
    const then = performance.now();
    const report = original ? original(raw, ledger.valuations, policy, 1, query) : ledger.compare(1, query)!;
    const elapsedMs = Math.round(performance.now() - then);
    samples.push(elapsedMs);
    const ask = report.groups[0]!;
    const proof = JSON.stringify([report.groups, report.excluded, report.cheapest, report.points.slice(0, 100)]);
    if (replay) assert.equal(proof, replay);
    replay = proof;
    console.log(JSON.stringify({ run: i + 1, n, elapsedMs, blocked: report.blocked, examined: report.events,
      offers: ask.item.count, median: ask.item.median, repeats: ask.item.excluded.duplicates, omitted: ask.delivered.omitted }));
    assert.equal(report.blocked, null);
    if (!original) {
      assert.equal(report.events, n);
      assert.equal(report.evidenceCount, n);
    }
    assert.equal(report.cheapest, null);
    assert.equal(ask.item.excluded.duplicates, n - 200);
    assert.equal(ask.observations, n);
    assert.equal(ask.item.count, 200);
    assert.equal(ask.item.median, 19950);
    assert.equal(ask.delivered.omitted, n);
  }
  samples.sort((a, b) => a - b);
  const percentile = (p: number) => samples[Math.ceil(p * samples.length) - 1];
  console.log(JSON.stringify({ plan, n, repeats, p50Ms: percentile(.5), p95Ms: percentile(.95),
    peakKiB: process.resourceUsage().maxRSS, platform: process.platform, node: process.version }));
  if (original) {
    const expected = original(raw, ledger.valuations, policy, 1, query);
    const { offset, events, nextCursor, previousCursor, evidenceCount, ...actual } = ledger.compare(1, query)!;
    let cursor = nextCursor;
    while (cursor) {
      const next = ledger.compare(1, { ...query, cursor })!;
      actual.points.push(...next.points);
      cursor = next.nextCursor;
    }
    assert.equal(actual.points.length, n);
    for (const group of actual.groups) {
      for (const stats of [group.item, group.delivered]) {
        assert.equal(stats.additionalOutlierIds, 0);
        Reflect.deleteProperty(stats, 'additionalOutlierIds');
      }
    }
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));
    console.log('Original and paged results agree for all ' + n + ' points, groups, exclusions and winner.');
  }
} finally {
  raw.close();
  ledger.close();
  rmSync(folder, { recursive: true, force: true });
}
