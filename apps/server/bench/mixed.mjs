import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, statfsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, workerData, parentPort, isMainThread } from 'node:worker_threads';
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
class BudgetStop extends Error {}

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

async function stage(root, target, limits) {
  const file = join(root, 'mixed.sqlite');
  const started = performance.now();
  const metrics = { target, accepted: 0, peakBytes: 0, peakWalBytes: 0, peakRssBytes: 0 };
  function inspect() {
    const wal = size(file + '-wal');
    const usage = size(file) + wal + size(file + '-shm');
    const fs = statfsSync(root);
    metrics.peakBytes = Math.max(metrics.peakBytes, usage);
    metrics.peakWalBytes = Math.max(metrics.peakWalBytes, wal);
    metrics.peakRssBytes = Math.max(metrics.peakRssBytes, process.memoryUsage.rss());
    if (usage + 64 * MiB > limits.fileBytes) throw new BudgetStop('file');
    if (fs.bavail * fs.bsize < limits.reserveBytes + 64 * MiB) throw new BudgetStop('reserve');
    if (metrics.peakRssBytes > limits.rssBytes) throw new BudgetStop('rss');
    if (performance.now() - started >= limits.stageMs) throw new BudgetStop('time');
  }
  const writes = [];
  const state = new Int32Array(new SharedArrayBuffer(4));
  try {
    inspect();
    const ledger = new Ledger(file, sources);
    let reader, reads, failure, exited;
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
    return { ...metrics, ...reads, status: 'written', batchMs: stats(writes),
      writerRowsPerSecond: Math.round(target * 1000 / writerMs),
      closedBytes: size(file), totalMs: performance.now() - started };
  } catch (error) {
    if (!(error instanceof BudgetStop)) throw error;
    return { ...metrics, status: 'stopped', reason: error.message, totalMs: performance.now() - started };
  }
}

export async function rehearse(maximum = 10_000, limits = {}) {
  assert.ok(targets.includes(maximum), 'Expected 10000, 100000 or 1000000 observations');
  const budget = { ...defaults, ...limits };
  for (const [key, value] of Object.entries(budget)) {
    assert.ok(Object.hasOwn(defaults, key) && Number.isSafeInteger(value) && value > 0);
    assert.ok(key === 'reserveBytes' ? value >= defaults[key] : value <= defaults[key]);
  }
  const stages = [];
  for (const target of targets.filter(t => t <= maximum)) {
    const root = mkdtempSync(join(tmpdir(), 'pc-scout-mixed-'));
    try {
      const result = await stage(root, target, budget);
      stages.push(result);
      if (result.status === 'stopped') break;
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  return { seed, batch, node: process.version, platform: process.platform, arch: process.arch, budget, stages };
}

if (!isMainThread && workerData?.state && workerData?.file) readLoop(workerData);
else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await rehearse(Number(process.argv[2] ?? 10_000));
  console.log(JSON.stringify(report));
  if (report.stages.at(-1).status === 'stopped') process.exitCode = 2;
}
