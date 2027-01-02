import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import { registerInventory } from '../src/inventory/routes.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger, RestartPage } from '../src/inventory/ledger.js';
import { at, run, sources } from './valuation-fixture.js';

function seed(ledger: Ledger) {
  const batch = run('many');
  const rows = Array.from({ length: 321 }, (_, i) => {
    const title = (i % 7 ? 'normal ' : '10%_OFF ') + 'memory-' + i;
    return run('kit-' + i, { title }).batches.get('shop')![0]!;
  });
  batch.batches.set('shop', rows);
  ledger.record(batch);
  return rows;
}

test('literal substring and tied cursor order match a full scan, including deep pages', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const rows = seed(ledger);
    for (const q of ['%', '10%_off', '_OFF', 'memory', 'no%match']) {
      const expected = rows.filter(row => row.title.toLowerCase().includes(q.toLowerCase()))
        .map(row => row.externalId).reverse();
      const found: string[] = [];
      let before: string | null = null;
      do {
        const page = ledger.inventory({ before: before ?? undefined, q, provider: 'shop', since: at, limit: 7 });
        found.push(...page.items.map(row => row.externalId));
        before = page.next;
      } while (before);
      assert.deepEqual(found, expected);
    }
  } finally { ledger.close(); }
});

test('strict pages bind filters and endpoint, expire on writes and never retain a read transaction', t => {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-consistent-'));
  const file = join(root, 'ledger.sqlite');
  const ledger = new Ledger(file, sources);
  const writer = new Ledger(file, sources);
  t.after(() => { writer.close(); ledger.close(); rmSync(root, { recursive: true, force: true }); });
  const rows = seed(ledger);
  const q = '10%_OFF';
  const first = ledger.inventory({ consistent: 1, q, limit: 3 });
  const before = first.next!;
  assert.match(before, /^v1:/);
  assert.throws(() => ledger.inventory({ before }), RestartPage);
  assert.throws(() => ledger.history(1, { before, q }), RestartPage);
  assert.throws(() => ledger.inventory({ before: before + 'a', q }), RestartPage);
  assert.throws(() => ledger.inventory({ before: at + ':100', consistent: 1 }), RestartPage);
  const found = first.items.map(row => row.externalId);
  let token: string | null = before;
  while (token) {
    const page = ledger.inventory({ q, limit: 4, before: token });
    found.push(...page.items.map(row => row.externalId));
    token = page.next;
  }
  assert.deepEqual(found, rows.filter(row => row.title.includes(q)).map(row => row.externalId).reverse());
  writer.record(run('later'));
  assert.throws(() => ledger.inventory({ q, before }), RestartPage);
  const restarted = ledger.inventory({ consistent: 1, q, limit: 3 });
  ledger.record(run('own'));
  assert.throws(() => ledger.inventory({ before: restarted.next!, q }), RestartPage);

  // Remove a real row through a separate connection with foreign keys on.
  const cursor = ledger.inventory({ consistent: 1, limit: 1 }).next!;
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA foreign_keys=ON; BEGIN;
      DELETE FROM product_decisions WHERE offer_id=321;
      UPDATE offers SET latest=NULL WHERE id=321;
      DELETE FROM observations WHERE offer_id=321;
      DELETE FROM offers WHERE id=321;
      COMMIT`);
  } finally { db.close(); }
  assert.throws(() => ledger.inventory({ before: cursor }), RestartPage);
  assert.ok(!ledger.inventory({ consistent: 1 }).items.some(row => row.offerId === 321));
});

test('history ties, restart response, old cursors and process restart', async t => {
  const ledger = new Ledger(':memory:', sources);
  const other = new Ledger(':memory:', sources);
  const app = Fastify();
  t.after(async () => { await app.close(); other.close(); ledger.close(); });
  registerInventory(app, ledger);
  for (let i = 0; i < 8; i++) ledger.record(run('run-' + i, { externalId: 'one' }, at));
  const path = '/api/inventory/1/history?limit=2';
  const legacy = await app.inject({ url: path });
  assert.match(legacy.json().next, /^\d+:\d+$/);
  const page = await app.inject({ url: path + '&consistent=1' });
  assert.equal(page.statusCode, 200);
  assert.equal(page.headers['cache-control'], 'no-store');
  const token = page.json().next;
  assert.throws(() => other.history(1, { before: token }), RestartPage);
  const ids = page.json().items.map((row: { observationId: number }) => row.observationId);
  let next = token;
  while (next) {
    const further = await app.inject({ url: path + '&before=' + next });
    assert.equal(further.statusCode, 200);
    ids.push(...further.json().items.map((row: { observationId: number }) => row.observationId));
    next = further.json().next;
  }
  assert.deepEqual(ids, [8,7,6,5,4,3,2,1]);
  for (const suffix of ['&provider=changed', '&q=different']) {
    const restart = await app.inject({ url: path + '&before=' + token + suffix });
    assert.equal(restart.statusCode, 409);
    assert.equal(restart.json().restart, true);
  }
  ledger.record(run('edit'));
  const stale = await app.inject({ url: path + '&before=' + token });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().restart, true);
});
