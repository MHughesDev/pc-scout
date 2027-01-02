import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statfsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Ledger } from '../../src/inventory/ledger.ts';
import { at, run, sources } from '../../test/valuation-fixture.ts';
import { authority, seed, ttl } from './authority.mjs';
import { calculate } from './client.mjs';

function clients(threaded) {
  const actors = new Map();
  return {
    async work(ticket) {
      if (!threaded) return calculate(ticket, ticket.owner);
      const owner = ticket.owner;
      if (!actors.has(owner)) actors.set(owner, new Worker(new URL('./client.mjs', import.meta.url), {
        workerData: { owner, trial: 'local-only' }, env: {}, execArgv: [],
      }));
      const worker = actors.get(owner);
      const reply = once(worker, 'message', { signal: AbortSignal.timeout(10_000) });
      worker.postMessage(ticket);
      const [result] = await reply;
      return result;
    },
    async close() { await Promise.all([...actors.values()].map(worker => worker.terminate())); },
  };
}

export async function rehearse(threaded = false) {
  if (process.env.PC_SCOUT_ARCHIVE_WITNESS) throw Error('Trial must run without operator authority settings');
  const started = performance.now();
  const volume = statfsSync(tmpdir());
  if (volume.bsize * volume.bavail < 128 * 1024 * 1024) throw Error('Insufficient trial space');
  const root = mkdtempSync(join(tmpdir(), 'pc-coordination-'));
  const jobs = 64;
  const control = join(root, 'synthetic-authority.sqlite');
  const inventory = join(root, 'synthetic-results.sqlite');
  const workers = clients(threaded);
  let db, ledger, now = at;
  const clock = () => now;
  let staleRejected = 0, unavailable = 0, revocations = 0, duplicateResults = 0;
  let lostAcknowledgments = 0, replayed = 0, appended = 0;
  try {
    db = new DatabaseSync(control);
    seed(db, jobs + 1, jobs + jobs / 8);
    let store = authority(db, clock);
    const accept = ({ ticket, price }) => store.accept(ticket, price);
    for (let id = 1; id <= jobs; id++) {
      now += 10;
      const first = store.claim(id, 'a');
      assert.ok(first);
      if (id % 8 === 1) {
        store.partition(true);
        assert.throws(() => store.dispatch(first), /unavailable/);
        assert.throws(() => store.claim(id + 1, 'b'), /unavailable/);
        unavailable += 2;
        now += 1000;
        store.partition(false);
      }
      if (id % 8 === 2) {
        store.revoke(id);
        assert.equal(store.dispatch(first), false);
        revocations++;
        continue;
      }
      assert.ok(store.dispatch(first));
      let result = await workers.work(first);
      if (id % 8 === 3) {
        now += ttl;
        const renewal = store.claim(id, 'b');
        assert.ok(store.dispatch(renewal));
        assert.equal(accept(result), 'stale');
        staleRejected++;
        result = await workers.work(renewal);
      }
      if (id % 8 === 4) {
        store.revoke(id);
        assert.equal(accept(result), 'stale');
        staleRejected++;
        revocations++;
        continue;
      }
      if (id % 8 === 5) {
        store.partition(true);
        assert.throws(() => accept(result), /unavailable/);
        unavailable++;
        now += 250;
        store.partition(false);
      }
      assert.equal(accept(result), 'accepted');
      if (id % 8 === 6) {
        lostAcknowledgments++;
        assert.equal(accept(result), 'duplicate');
        duplicateResults++;
        assert.throws(() => accept({ ...result, price: result.price + 1 }), /Conflicting/);
      }
    }
    // The final capacity boundary and outbox must survive a coordinator restart.
    db.close();
    db = new DatabaseSync(control);
    store = authority(db, clock);
    assert.equal(store.claim(jobs + 1, 'b'), undefined);
    assert.equal(store.report().spent, jobs + jobs / 8);
    ledger = new Ledger(inventory, sources);
    const expected = new Map();
    for (let row; (row = store.next());) {
      now += 10;
      const runId = 'synthetic-' + row.id;
      const event = run(runId, { price: row.price / 100 }, row.accepted);
      const result = ledger.record(event);
      appended += result.observed;
      if (row.id % 8 === 7 && result.status === 'stored') {
        // Drop the ledger acknowledgment after commit. Replay the same
        // outbox entry against an independently reopened writer.
        lostAcknowledgments++;
        ledger.close();
        ledger = new Ledger(inventory, sources);
        now += 500;
        continue;
      }
      if (result.status === 'replay') {
        assert.equal(result.observed, 0);
        replayed++;
      }
      assert.ok(store.acknowledge(row.id, row.generation));
      expected.set(runId, row.price);
    }
    ledger.close();
    ledger = undefined;
    const persisted = new DatabaseSync(inventory, { readOnly: true });
    try {
      const rows = persisted.prepare('SELECT run_id,amount FROM observations').all();
      assert.equal(rows.length, expected.size);
      for (const row of rows) {
        assert.equal(Math.round(row.amount * 100), expected.get(row.run_id));
        assert.ok(expected.delete(row.run_id));
      }
      assert.equal(expected.size, 0);
      for (const conn of [db, persisted]) {
        assert.equal(conn.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.equal(conn.prepare('PRAGMA foreign_key_check').get(), undefined);
      }
    } finally { persisted.close(); }
    const report = store.report();
    assert.equal(report.delivered, jobs - revocations);
    assert.equal(report.accepted, appended);
    return { topology: threaded ? 'two-local-threads' : 'two-logical-clients', jobs,
      ...report, staleRejected, unavailable, revocations, duplicateResults, lostAcknowledgments,
      replayed, appended, elapsedMs: Math.round(performance.now() - started) };
  } finally {
    await workers.close();
    ledger?.close();
    if (db?.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const threaded of [false, true]) console.log(JSON.stringify(await rehearse(threaded)));
}
