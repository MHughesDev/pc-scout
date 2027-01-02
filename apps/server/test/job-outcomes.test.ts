import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';

const at = Date.UTC(2026, 5, 1);
const provider = 'ebay-us';
function fixture(t: TestContext, sources = [provider]) {
  const dir = mkdtempSync(join(tmpdir(), 'scout-job-'));
  const file = join(dir, 'inventory.sqlite');
  const ledger = new Ledger(file, new Set(sources));
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  const saved = ledger.saved.save({
    name: 'Private search', query: { mode: 'part', category: 'memory', q: 'DDR5', includeProviders: sources },
    intervalMinutes: 60, enabled: true,
  }, undefined, at, () => 0);
  return { db, ledger, saved, queue: ledger.queue };
}

function attempt(now: number, failed = false): CollectionRun {
  return {
    id: 'discard', mode: 'live', startedMs: now, finishedMs: now + 1, kind: 'part', batches: new Map(),
    outcome: failed ? 'error' : 'completed',
    providers: [{ providerId: provider, state: failed ? 'error' : 'done', cost: 'free_open', name: 'fixture',
      tier: 'T1', elapsedMs: 1, pages: 1, fetched: 0, kept: 0, quality: { requests: 1, cacheHits: 0,
        extractionRejected: 0, duplicates: 0, capped: 0, layoutErrors: 0, unavailable: 0, reasons: {}, sourceRows: 0 } }],
  };
}

test('one scheduled job survives a deferral and retry with independent committed attempt IDs', t => {
  const { db, queue } = fixture(t);
  const one = queue.claim(at)!;
  queue.defer(one, at, at + 10);
  const two = queue.claim(at + 10)!;
  queue.finish(two, attempt(at + 10, true), 0, () => 0);
  const three = queue.claim(at + 30_011)!;
  queue.finish(three, attempt(at + 30_011));
  assert.equal(three.runId, one.runId);
  const jobs = db.prepare('SELECT * FROM scheduled_jobs_v1').all();
  assert.equal(jobs.length, 1);
  const j = jobs[0]!;
  assert.deepEqual([j.leases, j.checkpoints, j.deferrals, j.terminal], [3, 2, 1, 'done']);
  const runs = db.prepare(`SELECT e.run_id FROM collection_events e JOIN scheduled_attempts_v1 a USING(run_id)
    WHERE e.origin='schedule' AND a.job=?`).all(one.runId);
  assert.equal(new Set(runs.map(r => r.run_id)).size, 2);
  assert.doesNotMatch(JSON.stringify(j), /Private|DDR5/);
});
