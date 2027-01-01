import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statfsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.ts';

// Expand one isolated temporary SQLite file. Stop before a further batch
// could approach the rehearsal budget or leave insufficient temp headroom.
const targets = [1000, 10000, 100000, 250000];
const maximum = Number(process.argv[2] ?? 10000);
assert.ok(targets.includes(maximum), 'Choose 1000, 10000, 100000 or 250000 synthetic products');
const batch = 250, source = 'synthetic-products';
const start = Date.UTC(2026, 0, 1);
const template = normalizeListing({
  externalId: 'seed', url: 'https://sandbox.merchant.org/kit/seed',
  title: 'Synthetic DDR5 32GB 2x16GB desktop memory', price: 125, category: 'memory',
  structured: { brand: 'Synthetic Maker' }, identifiers: { mpn: 'SYN-00000000' },
}, { provider: { id: source, tier: 'T1', name: source, region: 'US' }, kind: 'part' });

function generate(from) {
  const time = start + from;
  const fetchedAt = new Date(time).toISOString();
  const rows = Array.from({ length: batch }, (_, i) => {
    const mpn = 'SYN-' + String(from + i).padStart(8, '0');
    return {
      ...template, id: source + ':' + mpn, externalId: mpn, fetchedAt,
      url: 'https://sandbox.merchant.org/kit/' + mpn, identifiers: { mpn },
      specs: { ...template.specs, mpn, attributes: { ...template.specs.attributes, 'product.mpn': mpn } },
    };
  });
  return {
    mode: 'live', kind: 'part', startedMs: time, finishedMs: time + 1, outcome: 'completed',
    id: 'synthetic-' + from, batches: new Map([[source, rows]]), providers: [{
      providerId: source, name: source, tier: 'T1', cost: 'free_open', state: 'done',
      elapsedMs: 1, kept: batch, postFiltered: 0, rawReceived: batch, rejected: 0, fetched: batch, pages: 1,
    }],
  };
}

const root = mkdtempSync(join(tmpdir(), 'pc-scout-products-'));
const file = join(root, 'inventory.sqlite');
let peak = 0;
function checkSpace() {
  const usage = readdirSync(root).reduce((sum, name) => sum + statSync(join(root, name)).size, 0);
  const fs = statfsSync(root);
  const free = fs.bavail * fs.bsize;
  peak = Math.max(peak, usage);
  if (usage + 64_000_000 >= 1_500_000_000 || free < 1_800_000_000 + 64_000_000) {
    throw new Error('Synthetic cohort storage budget reached');
  }
}

let total = 0, elapsed = 0;
try {
  checkSpace();
  for (const target of targets.filter(n => n <= maximum)) {
    const db = new Ledger(file, new Set([source]));
    try {
      while (total < target) {
        checkSpace();
        const input = generate(total);
        const before = performance.now();
        const result = db.record(input);
        elapsed += performance.now() - before;
        assert.equal(result.observed, batch);
        total += batch;
      }
      checkSpace();
    } finally { db.close(); }
    const reader = new DatabaseSync(file, { readOnly: true });
    try {
      const counts = reader.prepare(`SELECT
        (SELECT count(*) FROM products) AS products,
        (SELECT count(*) FROM product_keys) AS productKeys,
        (SELECT count(*) FROM product_decisions WHERE active=1 AND product_id IS NOT NULL) AS linked,
        (SELECT count(*) FROM offers) AS offers,
        (SELECT count(*) FROM observations) AS observations`).get();
      for (const value of Object.values(counts)) assert.equal(value, target);
      assert.equal(reader.prepare('PRAGMA foreign_key_check').get(), undefined);
      assert.equal(reader.prepare('PRAGMA quick_check').get().quick_check, 'ok');
      console.log(JSON.stringify({ node: process.version, ...counts, bytes: statSync(file).size,
        peakFiles: peak, ledgerWritesPerSecond: Math.round(1000 * total / elapsed), peakRssKiB: process.resourceUsage().maxRSS }));
    } finally { reader.close(); }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
