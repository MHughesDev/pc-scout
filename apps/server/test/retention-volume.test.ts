import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { normalizeListing, type Listing, type ProviderRunStatus } from '@pc-scout/core';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';

const sources = new Set(Array.from({ length: 5 }, (_, i) => 'sim-' + i));
const clock = Date.UTC(2026, 11, 31);

// Offline only. Five synthetic adapter batches at the server's 500-row cap.
function sample(n: number): CollectionRun {
  const ms = clock - (4 - n) * 3_600_000;
  const providers: ProviderRunStatus[] = [];
  const batches = new Map<string, Listing[]>();
  for (const providerId of sources) {
    providers.push({
      providerId, state: 'done', tier: 'T1', cost: 'free_open', name: providerId,
      elapsedMs: 1, kept: 500, postFiltered: 0, rawReceived: 500, rejected: 0, fetched: 500, pages: 5,
      quality: {
        requests: 0, cacheHits: 0, sourceRows: 500, duplicates: 0, extractionRejected: 0,
        capped: 0, unavailable: 0, layoutErrors: 0, reasons: {},
      },
    });
    const rows = Array.from({ length: 500 }, (_, i) => {
      const item = normalizeListing({
        title: 'DDR5 32GB (2x16GB) desktop memory', category: 'memory',
        price: 150 + n, externalId: 'kit-' + i, url: 'https://store.merchant.org/offer/' + i,
      }, { provider: { id: providerId, name: providerId, tier: 'T1' }, kind: 'part' })!;
      item.fetchedAt = new Date(ms).toISOString();
      return item;
    });
    batches.set(providerId, rows);
  }
  return {
    id: 'run-' + n, startedMs: ms, finishedMs: ms + 1000,
    providers, batches, mode: 'live', kind: 'part', outcome: 'completed',
  };
}

test('10,000 observations survive replays, late arrival, snapshot, restore and pagination', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-volume-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'sample.sqlite');
  const backup = join(root, 'snapshot.sqlite');
  const restored = join(root, 'restored.sqlite');
  const book = new Ledger(path, sources);
  const durations: number[] = [];
  try {
    for (const n of [0, 1, 3, 2]) {
      const run = sample(n);
      const begin = performance.now();
      assert.equal(book.record(run).observed, 2500);
      durations.push(Math.round(performance.now() - begin));
      assert.equal(book.record(run).status, 'replay');
    }
  } finally { book.close(); }
  const snap = backupInventory(path, backup);
  assert.deepEqual(restoreInventory(backup, restored), snap);
  const copy = new Ledger(restored, sources);
  try {
    const summary = copy.summary()!;
    assert.equal(summary.offers, 2500);
    assert.equal(summary.observations, 10000);
    assert.equal(summary.runs, 4);
    const seen = new Set<number>();
    let before: string | undefined;
    do {
      const page = copy.inventory({ limit: 100, before });
      for (const row of page.items) {
        assert.equal(row.data.price.amount, 153);
        assert.equal(seen.has(row.offerId), false);
        seen.add(row.offerId);
      }
      before = page.next ?? undefined;
    } while (before);
    assert.equal(seen.size, 2500);
    for (const offer of [1, 1000, 2499, 2500]) {
      assert.deepEqual(copy.history(offer).items.map(x => x.data.price.amount), [153, 152, 151, 150]);
    }
    const report = copy.quality(1, clock);
    assert.equal(report.providers.length, 5);
    for (const p of report.providers) {
      assert.equal(p.current.observed, 2000);
      assert.equal(p.current.unreconciled, 0);
    }
    t.diagnostic(JSON.stringify({ batchWriteMs: durations, closedDatabaseBytes: statSync(path).size }));
  } finally { copy.close(); }
});
