import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statfsSync, statSync } from 'node:fs';
import { availableParallelism, freemem, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, workerData, parentPort, isMainThread } from 'node:worker_threads';
import { backupInventory, restoreInventory } from '../src/inventory/backup.ts';
import { Ledger } from '../src/inventory/ledger.ts';
import { normalizeListing } from '@pc-scout/core';

const source = 'mixed-synthetic';
const sources = new Set([source]);
const batch = 250;
const seed = Date.UTC(2026, 0, 1);
const template = normalizeListing({
  externalId: 'seed', url: 'https://sandbox.merchant.org/kit/seed',
  title: 'Synthetic DDR5 32GB 2x16GB desktop memory', price: 125, category: 'memory',
  structured: { brand: 'Synthetic Maker' }, identifiers: { mpn: 'SYN-00000000' },
}, { provider: { id: source, tier: 'T1', name: source, region: 'US' }, kind: 'part' });
assert.ok(template);

// 25 new MPNs per cohort × 10 distinct source IDs per MPN × 10 visits.
// The same index yields the identical request even after a process restart.
export function mixedRun(index) {
  assert.ok(Number.isSafeInteger(index) && index >= 0);
  const start = seed + index * 1000;
  const fetchedAt = new Date(start).toISOString();
  const rows = Array.from({ length: batch }, (_, offset) => {
    const offer = Math.floor(index / 10) * batch + offset;
    const mpn = 'SYN-' + String(Math.floor(offer / 10)).padStart(8, '0');
    const externalId = 'kit-' + offer;
    return {
      ...template, id: source + ':' + externalId, externalId, fetchedAt,
      url: 'https://sandbox.merchant.org/kit/' + externalId, identifiers: { mpn },
      title: template.title + ' ' + mpn, price: { ...template.price, amount: 100 + (offer % 10) + index % 10 },
      specs: { ...template.specs, mpn, attributes: { ...template.specs.attributes, 'product.mpn': mpn } },
    };
  });
  return {
    mode: 'live', kind: 'part', startedMs: start, finishedMs: start + 1, outcome: 'completed',
    id: 'mixed-' + index, batches: new Map([[source, rows]]), providers: [{
      providerId: source, name: source, tier: 'T1', cost: 'free_open', state: 'done',
      elapsedMs: 1, kept: batch, postFiltered: 0, rawReceived: batch, rejected: 0, fetched: batch, pages: 1,
    }],
  };
}

const MiB = 1024 * 1024;
const defaults = { fileBytes: 2560 * MiB, reserveBytes: 1536 * MiB, rssBytes: 768 * MiB, stageMs: 300_000 };
const targets = [10_000, 100_000, 1_000_000];
const hostTargets = [...targets, 10_000_000, 100_000_000];
class BudgetStop extends Error {}

// Capacity forecasts are admission checks only. Start with PC-94's 100k
// width and time, then scale from the immediately preceding verified stage.
export function forecast(target, previous) {
  assert.ok(hostTargets.includes(target), 'Unsupported population');
  const baseline = previous ?? { target: 100_000, closedBytes: 153_800_704,
    totalMs: 53_600, peakWalBytes: 5_883_392, status: 'verified' };
  assert.ok(baseline.status === 'verified' && (!previous || previous.target === target / 10));
  for (const field of ['target', 'closedBytes', 'totalMs', 'peakWalBytes']) {
    assert.ok(Number.isFinite(baseline[field]) && baseline[field] > 0);
  }
  const ratio = target / baseline.target;
  const copyBytes = Math.ceil(baseline.closedBytes * ratio * 1.2);
  const walBytes = Math.max(64 * MiB, Math.ceil(2 * baseline.peakWalBytes));
  // Original + standalone backup + restored copy + rollback/work area.
  const scratchBytes = copyBytes * 4 + walBytes + 64 * MiB;
  const projectedMs = Math.ceil(baseline.totalMs * ratio * 1.25);
  return { target, copyBytes, walBytes, scratchBytes, projectedMs };
}

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const pct = p => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(3);
  return { samples: sorted.length, p50: pct(.5), p95: pct(.95), max: pct(1) };
}

function profile(values, fn) {
  const start = performance.now();
  const result = fn();
  values.push(performance.now() - start);
  return result;
}

// Dedicated thread, independent connection. The first sample establishes
// readiness so even small runs exercise all three production read paths.
function readLoop({ file, state }) {
  const ledger = new Ledger(file, sources);
  const page = [], timeline = [], miss = [];
  try {
    do {
      assert.equal(profile(page, () => ledger.inventory()).items.length, 30);
      assert.ok(profile(timeline, () => ledger.timeline(1)).considered >= 1);
      assert.equal(profile(miss, () => ledger.inventory({ q: 'nonexistent sku' })).items.length, 0);
      if (page.length === 1) parentPort.postMessage('ready');
      Atomics.wait(state, 0, 0, 10);
    } while (!Atomics.load(state, 0));
    parentPort.postMessage({ pageMs: stats(page), timelineMs: stats(timeline), titleMissMs: stats(miss) });
  } finally { ledger.close(); }
}

function size(path) { return statSync(path, { throwIfNoEntry: false })?.size ?? 0; }

function check(file, target) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const counts = db.prepare(`SELECT
      (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM offers) AS listings,
      (SELECT count(*) FROM observations) AS observations, (SELECT count(*) FROM runs) AS runs,
      (SELECT count(*) FROM product_decisions WHERE active=1 AND product_id IS NOT NULL) AS linked`).get();
    assert.equal(counts.products, target / 100);
    assert.equal(counts.listings, target / 10);
    assert.equal(counts.linked, target / 10);
    assert.equal(counts.observations, target);
    assert.equal(counts.runs, target / batch);
    assert.equal(db.prepare(`SELECT id FROM products p WHERE
      (SELECT count(*) FROM product_decisions d WHERE d.product_id=p.id AND active=1) <> 10 LIMIT 1`).get(), undefined);
    assert.equal(db.prepare(`SELECT o.id FROM offers o LEFT JOIN observations s ON s.id=o.latest
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
      WHERE s.offer_id IS NOT o.id OR o.last_ms IS NOT s.observed_ms OR d.product_id IS NOT 1+(o.id-1)/10
      OR s.amount <> 109+(o.id-1)%10
      OR o.latest IS NOT (SELECT id FROM observations WHERE offer_id=o.id ORDER BY observed_ms DESC,id DESC LIMIT 1)
      OR (SELECT count(*) FROM observations WHERE offer_id=o.id) <> 10 LIMIT 1`).get(), undefined);
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    return { ...counts };
  } finally { db.close(); }
}

function replay(file, target, inspect) {
  const start = performance.now();
  const ledger = new Ledger(file, sources);
  try {
    assert.equal(ledger.summary().observations, target);
    assert.equal(ledger.summary().offers, target / 10);
    assert.equal(ledger.history(1).items.length, 10);
    const reopenMs = performance.now() - start;
    for (let i = 0; i < target / batch; i++) {
      inspect();
      const result = ledger.record(mixedRun(i));
      assert.equal(result.status, 'replay');
      assert.equal(result.observed, 0);
    }
    return { reopenMs, replayMs: performance.now() - start - reopenMs, addedByReplay: 0 };
  } finally { ledger.close(); }
}

async function stage(root, target, limits, plan) {
  const file = join(root, 'mixed.sqlite');
  const started = performance.now();
  const metrics = { target, plan, accepted: 0, peakBytes: 0, peakWalBytes: 0, peakRssBytes: 0 };
  const backup = join(root, 'standalone.sqlite'), restored = join(root, 'restored.sqlite');
  function inspect(extra = 0) {
    const files = plan ? [file, backup, restored] : [file];
    const wal = files.reduce((total, path) => total + size(path + '-wal'), 0);
    const usage = files.reduce((total, path) => total + size(path) + size(path + '-shm') + size(path + '-journal'), wal);
    const fs = statfsSync(root);
    metrics.peakBytes = Math.max(metrics.peakBytes, usage);
    metrics.peakWalBytes = Math.max(metrics.peakWalBytes, wal);
    metrics.peakRssBytes = Math.max(metrics.peakRssBytes, process.memoryUsage.rss());
    if (usage + extra + 64 * MiB > limits.fileBytes) throw new BudgetStop('file');
    if (fs.bavail * fs.bsize < limits.reserveBytes + extra + 64 * MiB) throw new BudgetStop('reserve');
    if (metrics.peakRssBytes > limits.rssBytes) throw new BudgetStop('rss');
    if (target >= 1_000_000 && freemem() < 2 * 1024 * MiB) throw new BudgetStop('host-memory');
    if (performance.now() - started >= limits.stageMs) throw new BudgetStop('time');
  }
  const writes = [];
  let reads;
  const state = new Int32Array(new SharedArrayBuffer(4));
  try {
    if (plan) {
      const fs = statfsSync(root);
      if (plan.scratchBytes > limits.fileBytes) throw new BudgetStop('projected-file');
      if (plan.scratchBytes + limits.reserveBytes > fs.bavail * fs.bsize) throw new BudgetStop('projected-reserve');
      if (plan.projectedMs > limits.stageMs) throw new BudgetStop('projected-time');
    }
    inspect();
    const ledger = new Ledger(file, sources);
    let reader, failure, exited;
    try {
      for (let i = 0; i < target / batch; i++) {
        inspect();
        if (failure) throw failure;
        const run = mixedRun(i);
        assert.equal(profile(writes, () => ledger.record(run)).observed, batch);
        metrics.accepted += batch;
        if (i === 0) {
          reader = new Worker(new URL(import.meta.url), { workerData: { file, state } });
          reader.on('error', error => { failure = error; });
          reader.on('message', result => { if (result !== 'ready') reads = result; });
          exited = new Promise(resolve => reader.once('exit', resolve));
          assert.deepEqual(await Promise.race([once(reader, 'message'), exited]), ['ready']);
        }
      }
      inspect();
    } finally {
      Atomics.store(state, 0, 1);
      Atomics.notify(state, 0);
      if (reader) await exited;
      ledger.close();
    }
    if (failure) throw failure;
    assert.ok(reads);
    inspect();
    const writerMs = writes.reduce((a, b) => a + b, 0);
    const replays = replay(file, target, inspect);
    inspect();
    const counts = check(file, target);
    inspect();
    let recovery;
    if (plan) {
      // Writers have drained. Reserve the measured space for both copies
      // plus a rollback workspace before either synchronous VACUUM INTO.
      const copy = Math.max(plan.copyBytes, Math.ceil(size(file) * 1.2));
      inspect(3 * copy);
      const startedBackup = performance.now();
      const snapshot = backupInventory(file, backup);
      const backupMs = performance.now() - startedBackup;
      assert.equal(snapshot.counts.observations, target);
      assert.equal(snapshot.counts.offers, counts.listings);
      assert.equal(snapshot.counts.products, counts.products);
      inspect(2 * Math.max(copy, size(backup)));
      const startedRestore = performance.now();
      const restoredSnapshot = restoreInventory(backup, restored);
      const restoreMs = performance.now() - startedRestore;
      assert.deepEqual(restoredSnapshot, snapshot);
      inspect(copy);
      const restoredCounts = check(restored, target);
      assert.deepEqual(restoredCounts, counts);
      const retry = replay(restored, target, () => inspect(copy));
      assert.deepEqual(check(restored, target), counts);
      inspect(copy);
      recovery = { backupMs, restoreMs, backupBytes: size(backup), restoredBytes: size(restored),
        restoredCounts, restoredReopenMs: retry.reopenMs, restoredReplayMs: retry.replayMs,
        restoredReplayAdditions: retry.addedByReplay, integrity: 'ok' };
    }
    return { ...metrics, ...reads, ...replays, ...counts, recovery, status: 'verified', batchMs: stats(writes),
      writerRowsPerSecond: Math.round(target * 1000 / writerMs),
      closedBytes: size(file), totalMs: performance.now() - started };
  } catch (error) {
    if (!(error instanceof BudgetStop)) throw error;
    const batchMs = writes.length ? stats(writes) : null;
    return { ...metrics, ...reads, batchMs, status: 'stopped', reason: error.message, totalMs: performance.now() - started };
  }
}

export async function rehearse(maximum = 10_000, limits = {}, completed = () => {}) {
  assert.ok(!process.env.PC_SCOUT_ARCHIVE_WITNESS, 'Use a clean environment without a witness');
  assert.ok(targets.includes(maximum), 'Expected 10000, 100000 or 1000000 observations');
  const budget = { ...defaults, ...limits };
  for (const [key, value] of Object.entries(budget)) {
    assert.ok(Object.hasOwn(defaults, key) && Number.isSafeInteger(value) && value > 0);
    assert.ok(key === 'reserveBytes' ? value >= defaults[key] : value <= defaults[key]);
  }
  return execute(maximum, budget, completed, false);
}

// Larger populations need a separate authorization and an explicit budget.
// Hosts and their filesystem are selected by the operator outside this script.
export async function recoveryTrial(maximum, options, completed = () => {}) {
  assert.ok(!process.env.PC_SCOUT_ARCHIVE_WITNESS, 'Use a clean environment without a witness');
  assert.ok(hostTargets.includes(maximum), 'Unsupported population');
  assert.ok(maximum <= 100_000 || options?.privateHost === true, 'Approved private host required');
  const { scratchMiB, stageSeconds } = options ?? {};
  assert.ok(Number.isSafeInteger(scratchMiB) && scratchMiB > 0 && scratchMiB <= 2_097_152,
    'Explicit scratch ceiling in MiB required');
  assert.ok(Number.isSafeInteger(stageSeconds) && stageSeconds > 0 && stageSeconds <= 604_800,
    'Explicit stage deadline in seconds required');
  return execute(maximum, { ...defaults, fileBytes: scratchMiB * MiB, stageMs: stageSeconds * 1000 }, completed, true);
}

async function execute(maximum, budget, completed, recovery) {
  const stages = [];
  for (const target of hostTargets.filter(t => t <= maximum)) {
    const root = mkdtempSync(join(tmpdir(), 'pc-scout-mixed-'));
    try {
      const plan = recovery ? forecast(target, stages.at(-1)) : undefined;
      const result = await stage(root, target, budget, plan);
      stages.push(result);
      completed(result);
      if (result.status === 'stopped') break;
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  const lastVerified = stages.filter(s => s.status === 'verified').at(-1)?.target ?? 0;
  const lastRecovered = stages.filter(s => s.recovery?.integrity === 'ok').at(-1)?.target ?? 0;
  return { lastVerified, lastRecovered, seed, batch, node: process.version, platform: process.platform, arch: process.arch,
    availableCpus: availableParallelism(), hostMemory: totalmem(), filesystemType: statfsSync(tmpdir()).type,
    budget, stages };
}

if (!isMainThread && workerData?.state && workerData?.file) readLoop(workerData);
else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Flush each result to stderr even if a later stage is externally interrupted.
  const flush = stage => console.error(JSON.stringify(stage));
  const args = process.argv.slice(2);
  const recovery = args[0] === '--recovery' || args[0] === '--private-host';
  assert.ok(recovery ? args.length === 4 : args.length <= 1, 'Invalid mixed workload arguments');
  const report = recovery
    ? await recoveryTrial(Number(args[1]), { scratchMiB: Number(args[2]), stageSeconds: Number(args[3]),
      privateHost: args[0] === '--private-host' }, flush)
    : await rehearse(Number(args[0] ?? 10_000), {}, flush);
  console.log(JSON.stringify(report));
  if (report.stages.at(-1).status === 'stopped') process.exitCode = 2;
}
