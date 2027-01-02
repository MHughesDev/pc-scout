import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// Run from apps/server. The sandbox uses the real queue, lease checks and
// ledger with synthetic normalized observations. No engine or HTTP transport.
import { Ledger } from '../src/inventory/ledger.ts';
import { LEASE_MS } from '../src/saved/queue.ts';
import { retryWriter } from '../src/saved/retry.ts';
import { at, run } from '../test/valuation-fixture.ts';
const hour = 3600_000;
const provider = 'ebay-us';
const sources = new Set([provider]);
const leaseLimits = { global: 2, source: 2 };
const path = root => join(root, 'synthetic.sqlite');
const stamp = root => join(root, '.synthetic');

function write(db, job, now) {
  const hot = job.query.q.startsWith('hot ');
  const event = run(job.searchId, {
    identifiers: undefined, title: 'Synthetic DDR5 memory',
    ...(hot ? { auction: { bids: 1, currentBid: 80, endsAt: new Date(now + hour + 60000) } } : {}),
  }, now);
  const listing = event.batches.get('shop')[0];
  listing.provider.id = provider;
  event.batches = new Map([[provider,[listing]]]);
  event.providers[0].providerId = provider;
  const result = db.queue.finish(job, event, 0, () => 0, new Set([provider + ':' + listing.externalId]));
  assert.equal(result.observed, 1);
}

// Instrument BEGIN completion through COMMIT only in this synthetic child.
function timedClaim(queue, now, award, locks) {
  const exec = DatabaseSync.prototype.exec;
  let started;
  DatabaseSync.prototype.exec = function (sql) {
    exec.call(this, sql);
    if (sql === 'BEGIN IMMEDIATE') started = performance.now();
    if (started !== undefined && sql === 'COMMIT') locks.push(performance.now() - started);
  };
  try { return queue.claim(now, award); }
  finally { DatabaseSync.prototype.exec = exec; }
}

function child() {
  let db, stale;
  process.on('message', async msg => {
    try {
      if (msg.action === 'open') {
        assert.equal(dirname(msg.root), tmpdir());
        assert.match(basename(msg.root), /^pc-scout-workers-[A-Za-z0-9]{6}$/);
        assert.ok(lstatSync(msg.root).isDirectory() && lstatSync(path(msg.root)).isFile());
        assert.equal(readFileSync(stamp(msg.root), 'utf8'), msg.nonce);
        db = new Ledger(path(msg.root), sources);
        return process.send({ ok: true });
      }
      if (msg.action === 'hold') {
        stale = db.queue.claim(at);
        assert.equal(db.queue.reserve(stale, leaseLimits, at), 0);
        return process.send({ ok: stale.runId });
      }
      if (msg.action === 'takeover') {
        assert.equal(db.queue.claim(at + LEASE_MS - 1), undefined);
        const replacement = db.queue.claim(at + LEASE_MS);
        assert.equal(replacement.runId, msg.runId);
        assert.equal(db.queue.reserve(replacement, leaseLimits, at + LEASE_MS), 0);
        write(db, replacement, at + LEASE_MS);
        return process.send({ ok: true });
      }
      if (msg.action === 'late') {
        assert.throws(() => write(db, stale, at), /Lease lost/);
        return process.send({ ok: true });
      }
      if (msg.action === 'drain') {
        const times = [], committed = [], locks = [], limits = { global: msg.cap, source: msg.cap };
        let deferred = 0, busy = { claim: 0, reserve: 0, defer: 0, finish: 0 };
        const checkpoint = (operation, action, job, start) => retryWriter(() => {
          if (job) assert.ok(db.queue.owns(job, msg.now + Math.ceil(performance.now() - start)));
          return action();
        }, () => { busy[operation]++; });
        while (true) {
          const start = performance.now();
          const award = msg.legacy ? undefined : { limits, eligible: () => true };
          const job = await checkpoint('claim', () => timedClaim(db.queue, msg.now, award, locks));
          if (!job) break;
          times.push(performance.now() - start);
          const blocked = await checkpoint('reserve', () => db.queue.reserve(job, limits, msg.now), job, start);
          if (blocked) {
            assert.equal(blocked, msg.now + hour);
            await checkpoint('defer', () => db.queue.defer(job, msg.now, blocked), job, start);
            deferred++;
          } else {
            await checkpoint('finish', () => write(db, job, msg.now), job, start);
            committed.push(job.query.q);
          }
          await setImmediate();
        }
        return process.send({ ok: { times, locks, committed, deferred, busy } });
      }
      if (msg.action === 'close') {
        db.close();
        process.send({ ok: true }, () => process.disconnect());
      }
    } catch (error) { process.send({ error: error.stack }); }
  });
}

function call(proc, message) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      proc.off('message', result);
      proc.off('exit', gone);
      proc.off('error', gone);
    };
    const result = data => {
      finish();
      if (data.error) reject(new Error(data.error)); else resolve(data.ok);
    };
    const gone = () => { finish(); reject(new Error('Worker stopped')); };
    proc.once('message', result);
    proc.once('exit', gone);
    proc.once('error', gone);
    proc.send(message);
  });
}

function latency(times) {
  const sorted = times.slice().sort((a,b) => a-b);
  const at = r => Number(sorted[Math.ceil(r * sorted.length) - 1].toFixed(3));
  return { count: times.length, p50: at(.5), p95: at(.95), max: at(1) };
}

async function exercise(jobs, legacy) {
  assert.ok([32, 128, 512, 1000].includes(jobs), 'Choose 32, 128, 512 or 1000 synthetic schedules');
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-workers-'));
  const nonce = randomUUID();
  const cap = jobs / 8;
  let writer, observer;
  const workers = [];
  try {
    writeFileSync(stamp(root), nonce, { mode: 0o600 });
    writer = new Ledger(path(root), sources);
    const save = (q, time) => writer.saved.save({
      name: q, query: { mode: 'part', category: 'memory', q, includeProviders: [provider] },
      intervalMinutes: 60, enabled: true,
    }, undefined, time, () => 0);
    const fence = save('lease test', at);
    for (let n = 0; n < 2; n++) {
      const proc = fork(fileURLToPath(import.meta.url), ['--worker'], { execArgv: ['--import', 'tsx'],
        env: { PATH: process.env.PATH, TMPDIR: tmpdir(), TEMP: tmpdir(), TMP: tmpdir(), PC_SCOUT_MODE: 'fixtures' } });
      workers.push(proc);
      await call(proc, { action: 'open', root, nonce });
    }
    const runId = await call(workers[0], { action: 'hold' });
    await call(workers[1], { action: 'takeover', runId });
    await call(workers[0], { action: 'late' });
    writer.saved.delete(fence.id, fence.revision);
    observer = new DatabaseSync(path(root), { readOnly: true });
    const count = observer.prepare('SELECT count(*) AS n FROM observations');
    const requests = observer.prepare('SELECT count(*) AS n FROM scheduled_requests');
    assert.equal(count.get().n, 1);
    assert.equal(requests.get().n, 2);
    const seed = at + hour * 2;
    for (let i = 0; i < jobs; i++) save((i < cap ? 'hot ' : 'cold ') + i, seed);
    for (let i = 0; i < jobs; i++) write(writer, writer.queue.claim(seed), seed);
    assert.equal(count.get().n, jobs + 1);
    // Compare actual lease order and first reservation order, independent of completion order.
    const trace = new DatabaseSync(path(root));
    try {
      trace.exec(`CREATE TABLE synthetic_claims (seq INTEGER PRIMARY KEY, name TEXT) STRICT;
        CREATE TRIGGER synthetic_order AFTER UPDATE OF token ON saved_searches WHEN NEW.token IS NOT NULL
        BEGIN INSERT INTO synthetic_claims(name) VALUES (NEW.name); END;`);
    } finally { trace.close(); }
    const results = [0,0], wins = new Set(), claims = [], locks = [], samples = [], waves = [], waits = [];
    let busy = { claim: 0, reserve: 0, defer: 0, finish: 0 }, deferred = 0, abandonedSlots = 0;
    for (let i = 1; i <= 9; i++) {
      const now = seed + hour * i;
      observer.exec('BEGIN');
      const baseline = count.get().n;
      let changed = false, reading = true;
      const reader = (async () => {
        while (reading) {
          const start = performance.now();
          if (count.get().n !== baseline) changed = true;
          samples.push(performance.now() - start);
          await setTimeout(1);
        }
      })();
      const begin = performance.now();
      let wave;
      try {
        wave = await Promise.all(workers.map(proc => call(proc, { action: 'drain', cap, now, legacy })));
      } finally {
        reading = false;
        await reader;
        observer.exec('COMMIT');
      }
      assert.equal(changed, false);
      assert.equal(count.get().n, baseline + cap);
      assert.equal(requests.get().n, cap);
      assert.equal(writer.queue.summary(now).due, 0);
      const replies = wave.flatMap(w => w.committed);
      abandonedSlots += requests.get().n - replies.length;
      assert.equal(replies.length, cap);
      for (const key of replies) {
        if (!wins.has(key)) waits.push(i - 1);
        wins.add(key);
      }
      wave.forEach((report, n) => {
        results[n] += report.times.length;
        claims.push(...report.times);
        locks.push(...report.locks);
        deferred += report.deferred;
        for (const key of Object.keys(busy)) busy[key] += report.busy[key];
      });
      waves.push({ ms: Math.ceil(performance.now() - begin), hot: replies.filter(q => q.startsWith('hot ')).length, distinct: wins.size });
    }
    const firstClaims = observer.prepare('SELECT name FROM synthetic_claims ORDER BY seq LIMIT ?').all(cap);
    const urgentClaims = firstClaims.filter(row => row.name.startsWith('hot ')).length;
    assert.equal(urgentClaims, cap);
    assert.ok(waves[0].hot >= cap - Number(legacy));
    assert.ok(waves[7].distinct >= jobs - Number(legacy));
    assert.equal(wins.size, jobs);
    assert.equal(claims.length, jobs * waves.length);
    assert.equal(deferred, (jobs - cap) * waves.length);
    assert.ok(results.every(n => n > 0));
    await Promise.all(workers.map(proc => call(proc, { action: 'close' })));
    observer.close(); observer = undefined;
    writer.close(); writer = undefined;
    observer = new DatabaseSync(path(root), { readOnly: true });
    const row = observer.prepare('SELECT count(*) AS observations, count(DISTINCT run_id) AS uniqueRuns FROM observations').get();
    assert.equal(row.observations, 1 + jobs + cap * waves.length);
    assert.equal(row.uniqueRuns, row.observations);
    assert.equal(observer.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(observer.prepare('PRAGMA foreign_key_check').get(), undefined);
    console.log(JSON.stringify({ node: process.version, jobs, cap, urgentClaims, workers: results, waves, busy, deferred,
      mode: legacy ? 'split' : 'atomic', urgentDisplaced: cap - waves[0].hot, abandonedSlots,
      firstWaitWaves: latency(waits), claimLockMs: latency(locks), claimMs: latency(claims), readerMs: latency(samples), afterReopen: row }));
  } finally {
    for (const p of workers) if (p.connected) p.kill();
    observer?.close();
    writer?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.send && process.argv[2] === '--worker') child();
else await exercise(Number(process.argv[2] ?? 32), process.argv[3] === '--legacy');
