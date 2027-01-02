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
