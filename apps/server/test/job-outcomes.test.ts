import { jobCounts } from '../src/inventory/job-outcomes.js';
import { LEASE_MS } from '../src/saved/queue.js';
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


test('a renewed lease is still one grant, crash before dispatch and clean interruption can recover once', t => {
  const { queue, db } = fixture(t);
  const one = queue.claim(at)!;
  db.prepare('UPDATE saved_searches SET lease_ms=lease_ms+20 WHERE token=?').run(one.token);
  const end = at + LEASE_MS + 20;
  let j = jobCounts(db, end - 1);
  assert.deepEqual([j.running, j.renewals, j.leases, j.attempts], [1, 1, 1, 0]);
  j = jobCounts(db, end);
  assert.deepEqual([j.due, j.abandoned, j.expirations, j.attempts], [1, 1, 1, 0]);
  const next = queue.claim(end)!;
  assert.throws(() => queue.finish(one, attempt(end)), /Lease lost/);
  queue.release(next);
  j = jobCounts(db, end);
  assert.deepEqual([j.expirations, j.interrupted, j.releases, j.attempts], [1, 1, 1, 0]);
  queue.finish(queue.claim(end)!, attempt(end));
  j = jobCounts(db, end + 1);
  assert.deepEqual([j.jobs, j.leases, j.complete, j.recovered, j.linked, j.residual], [1, 3, 1, 1, 1, 0]);
  db.exec('DELETE FROM scheduled_attempts_v1');
  j = jobCounts(db, end + 1);
  assert.deepEqual([j.complete, j.linked, j.residual], [0, 0, 1]);
});

test('revocation cancels active and queued siblings without recording a late result', t => {
  const { ledger, db, queue, saved } = fixture(t, [provider, 'mercadolibre-ar']);
  const job = queue.claim(at)!;
  ledger.saved.pause(saved.id, saved.revision);
  assert.throws(() => queue.finish(job, attempt(at + 10)), /Lease lost/);
  const j = jobCounts(db, at + 11);
  assert.deepEqual([j.jobs, j.cancelled, j.running, j.attempts, j.recovered], [2, 2, 0, 0, 0]);
});

test('lateness uses the original due time while partial and cache-only results remain incomplete', t => {
  const { queue, db } = fixture(t);
  const late = at + 3_600_000;
  const run = attempt(late);
  run.providers[0]!.truncated = true;
  queue.finish(queue.claim(late)!, run);
  const later = late + 3_600_000;
  const cached = attempt(later);
  cached.providers[0]!.quality!.cacheHits = 1;
  queue.finish(queue.claim(later)!, cached);
  const j = jobCounts(db, later + 1);
  assert.deepEqual([j.jobs, j.partial, j.inconclusive, j.late, j.complete], [2, 1, 1, 1, 0]);
});

test('three failed attempts close one job', t => {
  const { queue, db } = fixture(t);
  for (const ms of [at, at + 30_001, at + 90_002]) {
    queue.finish(queue.claim(ms)!, attempt(ms, true), 0, () => 0);
  }
  const j = jobCounts(db, at + 90_003);
  assert.deepEqual([j.jobs, j.failed, j.attempts, j.linked, j.residual], [1, 1, 3, 3, 0]);
});
