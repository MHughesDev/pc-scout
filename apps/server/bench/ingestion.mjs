import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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

function measure(chunk) {
  const root = mkdtempSync(join(tmpdir(), 'synthetic-ingestion-'));
  const file = join(root, 'ingest.sqlite');
  let ledger;
  try {
    ledger = new Ledger(file, sources);
    const totals = { chunk, maxStageBytes: 0, normalizationMs: 0, ...writeProfile(), maxTransactionMs: 0, observed: 0, rejected: 0 };
    const start = performance.now();
    for (let i = 0; i < 5; i++) {
      const { event, normalizationMs } = input(i, 500);
      const profile = writeProfile();
      const stage = chunk ? ledger.beginStage(event, chunk, profile) : undefined;
      if (stage) {
        stage.append('shop', event.batches.get('shop'));
        totals.maxStageBytes = Math.max(totals.maxStageBytes, stage.bytes());
      }
      const written = stage ? stage.complete(event) : ledger.record(event, undefined, undefined, undefined, profile);
      assert.equal(written.status, 'stored');
      totals.normalizationMs += normalizationMs;
      for (const [key, value] of Object.entries(profile)) totals[key] += value;
      totals.maxTransactionMs = Math.max(totals.maxTransactionMs, profile.transactionMs);
      totals.observed += written.observed;
      totals.rejected += written.rejected;
    }
    const elapsed = performance.now() - start;
    assert.equal(ledger.summary().observations, totals.observed);
    const verification = new DatabaseSync(file, { readOnly: true });
    try {
      const ids = verification.prepare(`SELECT s.id, s.run_id, s.offer_id, o.external_id, s.amount,
        d.product_id FROM observations s JOIN offers o ON o.id=s.offer_id
        JOIN product_decisions d ON d.offer_id=o.id AND d.active=1 ORDER BY s.id`).all();
      const rejected = verification.prepare(`SELECT r.run_id, r.normalized, r.observed, r.rejected,
        r.repeated, q.reasons FROM provider_runs r JOIN provider_quality q ON q.run_id=r.run_id
        AND q.provider=r.provider ORDER BY r.run_id`).all();
      assert.equal(ids.length, totals.observed);
      assert.equal(verification.prepare('PRAGMA foreign_key_check').get(), undefined);
      return { ids, rejected, metrics: { ...totals, rowsPerSecond: Math.round(totals.observed * 1000 / elapsed),
      peakRss: process.resourceUsage().maxRSS * 1024, walBytes: statSync(file + '-wal').size } };
    } finally { verification.close(); }
  } finally { ledger?.close(); rmSync(root, { recursive: true, force: true }); }
}
const direct = measure(0);
console.log(JSON.stringify(direct.metrics));
for (const chunk of [25, 100, 500]) {
  const staged = measure(chunk);
  assert.deepEqual(staged.ids, direct.ids);
  assert.deepEqual(staged.rejected, direct.rejected);
  console.log(JSON.stringify({ ...staged.metrics, parity: true }));
}
