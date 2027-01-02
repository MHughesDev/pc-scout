import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';

const now = 1_800_000_000_000;
const limits = { global: 1, source: 1 };
const provider = 'ebay-us';
function race(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'auction-race-'));
  const file = join(root, 'test.sqlite');
  const a = new Ledger(file, new Set([provider]));
  const b = new Ledger(file, new Set([provider]));
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close(); a.close(); b.close();
    rmSync(root, { recursive: true, force: true });
  });
  function schedule(q: string) {
    return a.saved.save({ name: q, intervalMinutes: 60, enabled: true,
      query: { mode: 'part', category: 'memory', q, includeProviders: [provider] } }, undefined, now, () => 0);
  }
  const cold = schedule('ordinary'), hot = schedule('urgent');
  db.prepare('INSERT INTO scheduled_priorities_v1(search_id,provider,deadline_ms) VALUES(?,?,?)')
    .run(hot.id, provider, now + 60_000);
  const spent = () => db.prepare('SELECT count(*) AS n FROM scheduled_requests').get()!.n;
  return { a, b, db, cold, hot, spent };
}

test('legacy split claim reproduces a displaced imminent auction when the first worker stalls', t => {
  const { a, b, hot, cold, spent } = race(t);
  const urgent = a.queue.claim(now)!;
  const ordinary = b.queue.claim(now)!;
  assert.equal(urgent.searchId, hot.id);
  assert.equal(ordinary.searchId, cold.id);
  assert.equal(b.queue.reserve(ordinary, limits, now), 0);
  assert.equal(a.queue.reserve(urgent, limits, now), now + 3_600_000);
  assert.equal(spent(), 1);
});

const award = { limits, eligible: () => true };

test('award and lease are atomic, first ticket is single-use and dispatch anchors the trailing hour', t => {
  const { a, b, hot, cold, spent } = race(t);
  const urgent = a.queue.claim(now, award)!;
  const ordinary = b.queue.claim(now, award)!;
  assert.equal(urgent.searchId, hot.id);
  assert.equal(ordinary.searchId, cold.id);
  assert.ok(a.queue.awarded(urgent));
  assert.equal(b.queue.awarded(ordinary), false);
  assert.equal(spent(), 1);
  assert.equal(b.queue.reserve(ordinary, limits, now), now + 3_600_000);
  assert.equal(a.queue.reserve(urgent, limits, now + 300), 0);
  assert.equal(a.queue.reserve(urgent, limits, now + 301), now + 3_600_300);
  assert.equal(spent(), 1);
});

test('a later cooldown, revoked eligibility or lost lease cannot spend the first ticket', t => {
  const { a, b, spent, hot } = race(t);
  const urgent = a.queue.claim(now, award)!;
  assert.throws(() => a.queue.reserve(urgent, limits, now, () => false), /permission/);
  b.queue.cooldown(provider, now, 30_000);
  assert.equal(a.queue.reserve(urgent, limits, now), now + 30_000);
  b.saved.pause(hot.id, hot.revision);
  assert.throws(() => a.queue.reserve(urgent, limits, now + 30_000), /Lease/);
  assert.equal(spent(), 1);
});

test('a failed quota charge cannot leave a lease and an ineligible adapter receives no award', t => {
  const { a, b, db, spent, hot } = race(t);
  db.exec("CREATE TRIGGER reject BEFORE INSERT ON scheduled_requests BEGIN SELECT RAISE(ABORT,'quota failed'); END");
  assert.throws(() => a.queue.claim(now, award), /quota failed/);
  assert.equal(spent(), 0);
  const job = b.queue.claim(now, { limits, eligible: () => false })!;
  assert.equal(job.searchId, hot.id);
  assert.equal(b.queue.awarded(job), false);
  assert.equal(spent(), 0);
});
