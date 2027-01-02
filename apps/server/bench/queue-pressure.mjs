import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statSync, statfsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Worker, workerData, isMainThread, parentPort } from 'node:worker_threads';
import { Ledger } from '../src/inventory/ledger.ts';
import { LEASE_MS } from '../src/saved/queue.ts';
import { retryWriter } from '../src/saved/retry.ts';
import { at, run } from '../test/valuation-fixture.ts';

const hour = 3600_000, now = at + 2 * hour;
const provider = 'ebay-us', sources = new Set([provider]);
const sizes = [32, 128, 512, 1000];
const limits = { reserve: 1536 * 1024 ** 2, bytes: 512 * 1024 ** 2, ms: 120_000, rss: 768 * 1024 ** 2 };

function check(file, start) {
  const fs = statfsSync(file);
  const bytes = ['', '-wal', '-shm'].reduce((sum, suffix) =>
    sum + (statSync(file + suffix, { throwIfNoEntry: false })?.size ?? 0), 0);
  assert.ok(fs.bavail * fs.bsize > limits.reserve + 16 * 1024 ** 2 && bytes < limits.bytes - 16 * 1024 ** 2,
    'Queue rehearsal scratch space limit');
  assert.ok(performance.now() - start < limits.ms && process.memoryUsage.rss() < limits.rss,
    'Queue rehearsal runtime or memory limit');
}

function complete(db, job, clock) {
  const event = run(job.searchId, { identifiers: undefined, title: 'Synthetic memory' }, clock);
  const listing = event.batches.get('shop')[0];
  listing.provider.id = provider;
  event.batches = new Map([[provider, [listing]]]);
  event.providers[0].providerId = provider;
  assert.equal(db.queue.finish(job, event, 0, () => 0).observed, 1);
}

function seed(db, trace, jobs, file, start) {
  const save = (q, time) => db.saved.save({
    name: q, query: { mode: 'part', category: 'memory', q, includeProviders: [provider] },
    intervalMinutes: 60, enabled: true,
  }, undefined, time, () => 0);
  const fence = save('expiry case', at);
  const old = db.queue.claim(at);
  const pair = { global: 2, source: 2 };
  assert.equal(db.queue.reserve(old, pair, at), 0);
  assert.equal(db.queue.claim(at + LEASE_MS - 1), undefined);
  const replacement = db.queue.claim(at + LEASE_MS);
  assert.equal(replacement.runId, old.runId);
  assert.equal(db.queue.reserve(replacement, pair, at + LEASE_MS), 0);
  complete(db, replacement, at + LEASE_MS);
  assert.throws(() => complete(db, old, at), /Lease lost/);
  assert.equal(trace.prepare('SELECT count(*) n FROM scheduled_requests').get().n, 2);
  db.saved.delete(fence.id, fence.revision);

  // Fix the final tie-breaker as well as the order and deadline of every job.
  const stable = trace.prepare('UPDATE saved_searches SET id=? WHERE id=?');
  const urgent = trace.prepare('INSERT INTO scheduled_priorities_v1(search_id, provider, deadline_ms) VALUES(?,?,?)');
  for (let i = 0; i < jobs; i++) {
    check(file, start);
    const id = 'synthetic-' + String(i).padStart(4, '0');
    const saved = save(id, now);
    stable.run(id, saved.id);
    if (i < jobs / 8) urgent.run(id, provider, now + 60_000);
  }
}

function context(db, cap, file, start) {
  const trace = { claims: [], completions: [], awards: [], retries: 0 };
  const quota = { global: cap, source: cap };
  const attempt = action => retryWriter(action, () => trace.retries++);
  async function claim() {
    check(file, start);
    const began = performance.now();
    const job = await attempt(() => db.queue.claim(now));
    if (!job) return;
    trace.claims.push(performance.now() - began);
    job.clock = () => now + Math.ceil(performance.now() - began);
    return { job, began };
  }
  async function reserve({ job }) {
    // Simulate a fixed request clock. Ownership is rechecked against elapsed
    // time when writing a result or deferral, independently of response time.
    const blocked = await attempt(() => db.queue.reserve(job, quota, now));
    if (blocked) {
      assert.ok(blocked >= now + hour);
      await attempt(() => db.queue.defer(job, now, blocked));
      return;
    }
    trace.awards.push(job.searchId);
    return true;
  }
  async function commit({ job, began }) {
    await attempt(() => complete(db, job, now));
    trace.completions.push(performance.now() - began);
  }
  async function dispatch(item) {
    if (await reserve(item)) await commit(item);
  }
  async function drain() {
    for (let item; (item = await claim());) {
      await dispatch(item);
      await setImmediate();
    }
  }
  return { trace, claim, dispatch, reserve, commit, drain };
}

async function peer({ file, cap }) {
  const db = new Ledger(file, sources);
  try {
    const worker = context(db, cap, file, performance.now());
    parentPort.postMessage('ready');
    await once(parentPort, 'message');
    while (worker.trace.awards.length < cap) await worker.dispatch(await worker.claim());
    parentPort.postMessage('spent');
    await worker.drain();
    parentPort.postMessage(worker.trace);
  } finally { db.close(); }
}

async function contend(worker, file, cap) {
  const other = new Worker(new URL(import.meta.url), { workerData: { cap, file } });
  try {
    assert.deepEqual(await once(other, 'message'), ['ready']);
    const stalled = await worker.claim();
    assert.equal(stalled.job.searchId, 'synthetic-0000');
    other.postMessage('go');
    assert.deepEqual(await once(other, 'message'), ['spent']);
    const [report] = await Promise.all([
      once(other, 'message'), worker.dispatch(stalled).then(() => worker.drain()),
    ]);
    return [worker.trace, report[0]];
  } finally { await other.terminate(); }
}

function percentile(times, p) {
  const sorted = times.slice().sort((a,b) => a-b);
  return +sorted[Math.ceil(p * sorted.length)-1].toFixed(3);
}

async function compare(mode, worker, file, cap) {
  if (mode === 'fenced') return contend(worker, file, cap);
  const stalled = await worker.claim();
  assert.equal(stalled.job.searchId, 'synthetic-0000');
  if (mode === 'single') {
    await setTimeout(50);
    await worker.dispatch(stalled);
  } else {
    // Simulate one authority deciding all reservations, with two clients.
    // Client A pauses *after* its allocation. B consumes all remaining
    // capacity through the same authority before A supplies its result.
    assert.equal(await worker.reserve(stalled), true);
    while (worker.trace.awards.length < cap) await worker.dispatch(await worker.claim());
    await worker.commit(stalled);
  }
  await worker.drain();
  return [worker.trace];
}

export async function pressure(jobs, mode = 'fenced') {
  assert.ok(['single', 'fenced', 'authority'].includes(mode));
  assert.ok(sizes.includes(jobs));
  const root = mkdtempSync(join(tmpdir(), 'queue-pressure-'));
  const file = join(root, 'queue.sqlite'), cap = jobs / 8;
  const start = performance.now();
  let db, reader;
  try {
    db = new Ledger(file, sources);
    const setup = new DatabaseSync(file);
    try { seed(db, setup, jobs, file, start); } finally { setup.close(); }
    reader = new DatabaseSync(file, { readOnly: true });
    reader.exec('BEGIN');
    const count = reader.prepare('SELECT count(*) n FROM observations');
    assert.equal(count.get().n, 1);
    const worker = context(db, cap, file, start);
    const began = performance.now();
    const traces = await compare(mode, worker, file, cap);
    const drainMs = Math.ceil(performance.now() - began);
    const walBytes = statSync(file + '-wal').size;
    assert.equal(count.get().n, 1);
    reader.exec('COMMIT');
    assert.equal(count.get().n, cap + 1);
    assert.equal(reader.prepare('SELECT count(*) n FROM scheduled_requests').get().n, cap);
    assert.equal(db.queue.summary(now).due, 0);
    const awards = traces.flatMap(t => t.awards);
    assert.equal(new Set(awards).size, cap);
    assert.equal(traces.flatMap(t => t.claims).length, jobs);
    assert.equal(reader.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(reader.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    const claims = traces.flatMap(t => t.claims), completions = traces.flatMap(t => t.completions);
    const missed = cap - awards.filter(id => Number(id.slice(-4)) < cap).length;
    assert.equal(missed, mode === 'fenced' ? 1 : 0);
    assert.equal(completions.length, cap);
    assert.ok(drainMs < 60_000, 'Drain crossed the simulated auction deadline');
    return { jobs, mode, cap, awards, missed, staleRejected: 1, claims: traces.map(t => t.claims.length),
      claimP95: percentile(claims, .95), commitP95: percentile(completions, .95),
      slowestClaim: percentile(claims, 1), slowestCommit: percentile(completions, 1),
      aboveOneSecond: claims.filter(ms => ms >= 1000).length,
      retries: traces.reduce((n,t) => n + t.retries, 0), drainMs, walBytes,
      processRss: process.memoryUsage.rss(), elapsedMs: Math.ceil(performance.now() - start) };
  } finally {
    reader?.close();
    db?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (!isMainThread && workerData?.cap) await peer(workerData);
else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const maximum = Number(process.argv[2] ?? 32);
  assert.ok(sizes.includes(maximum));
  console.log(JSON.stringify({ limits, node: process.version, arch: process.arch, seed: at }));
  for (const jobs of sizes.filter(n => n <= maximum)) {
    for (const mode of ['single', 'fenced', 'authority']) console.log(JSON.stringify(await pressure(jobs, mode)));
  }
}
