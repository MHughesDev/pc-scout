import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger, writeProfile } from '../src/inventory/ledger.ts';
import { at, run, sources } from '../test/valuation-fixture.ts';

function input(cohort, n) {
  const event = run('seed-' + cohort);
  const start = performance.now();
  const rows = Array.from({ length: n }, (_, index) => {
    const id = 'kit-' + (index % 19 === 1 ? index - 1 : index);
    const row = run(id, { price: 100 + index % 20 }, at + cohort).batches.get('shop')[0];
    if (index % 17 === 0) row.url = 'rejected';
    return row;
  });
  event.batches.set('shop', rows);
  const status = event.providers[0];
  status.kept = status.fetched = status.rawReceived = status.quality.sourceRows = n;
  event.finishedMs = at + cohort + 1;
  return { event, normalizationMs: performance.now() - start };
}

function measure() {
  const root = mkdtempSync(join(tmpdir(), 'synthetic-ingestion-'));
  const file = join(root, 'ingest.sqlite');
  let ledger;
  try {
    ledger = new Ledger(file, sources);
    const totals = { normalizationMs: 0, ...writeProfile(), maxTransactionMs: 0, observed: 0, rejected: 0 };
    const start = performance.now();
    for (let i = 0; i < 5; i++) {
      const { event, normalizationMs } = input(i, 500);
      const profile = writeProfile();
      const written = ledger.record(event, undefined, undefined, undefined, profile);
      assert.equal(written.status, 'stored');
      totals.normalizationMs += normalizationMs;
      for (const [key, value] of Object.entries(profile)) totals[key] += value;
      totals.maxTransactionMs = Math.max(totals.maxTransactionMs, profile.transactionMs);
      totals.observed += written.observed;
      totals.rejected += written.rejected;
    }
    const elapsed = performance.now() - start;
    assert.equal(ledger.summary().observations, totals.observed);
    return { ...totals, rowsPerSecond: Math.round(totals.observed * 1000 / elapsed),
      peakRss: process.resourceUsage().maxRSS * 1024, walBytes: statSync(file + '-wal').size };
  } finally { ledger?.close(); rmSync(root, { recursive: true, force: true }); }
}
console.log(JSON.stringify(measure()));
