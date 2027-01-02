import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/inventory/ledger.ts';
import { at, run, sources } from '../test/valuation-fixture.ts';

const batch = 250;
function cohort(n) {
  const event = run('page-' + n);
  const base = event.batches.get('shop')[0];
  const rows = Array.from({ length: batch }, (_, i) => {
    const index = n * batch + i;
    const externalId = 'sku-' + index;
    const title = (index % 101 === 0 ? '10%_Off ' : '') + 'DDR5 memory ' + index;
    return { ...base, externalId, title, url: 'https://sandbox.merchant.org/' + externalId };
  });
  event.batches.set('shop', rows);
  const status = event.providers[0];
  status.kept = status.fetched = status.rawReceived = status.quality.sourceRows = batch;
  return event;
}

function sample(ledger, filters) {
  const first = ledger.inventory(filters);
  const times = Array.from({ length: 21 }, () => {
    const start = performance.now();
    const page = ledger.inventory(filters);
    const elapsed = performance.now() - start;
    assert.deepEqual(page.items.map(i => i.offerId), first.items.map(i => i.offerId));
    return elapsed;
  }).sort((a,b) => a - b);
  return { count: first.items.length, bytes: Buffer.byteLength(JSON.stringify(first)),
    p50: +times[10].toFixed(3), p95: +times[19].toFixed(3) };
}

function measure(candidate) {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-pages-'));
  const file = join(root, 'pages.sqlite');
  let ledger, db;
  try {
    ledger = new Ledger(file, sources);
    db = new DatabaseSync(file);
    if (candidate) db.exec(`DROP INDEX offers_source_seen;
      CREATE INDEX offers_source_seen ON offers(provider,last_ms DESC,id DESC,title_lower)`);
    const started = performance.now();
    for (let i = 0; i < 20; i++) assert.equal(ledger.record(cohort(i)).observed, batch);
    const writeMs = performance.now() - started;
    assert.equal(ledger.summary().offers, 5000);
    const last = ledger.inventory({ before: at + ':501' });
    assert.equal(last.items[0].offerId, 500);
    const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT latest FROM offers
      WHERE provider=? AND (last_ms,id)<(?,?) AND instr(title_lower,lower(?))>0
      ORDER BY last_ms DESC,id DESC LIMIT 31`).all('shop', at, 501, '10%_off').map(r => r.detail);
    const cursor = ledger.inventory({ consistent: 1, provider: 'shop', limit: 100 }).next;
    const probes = {
      consistent: sample(ledger, { provider: 'shop', before: cursor }),
      miss: sample(ledger, { q: 'no such sku' }),
      sparse: sample(ledger, { provider: 'shop', q: '10%_off' }),
      deep: sample(ledger, { before: at + ':501' }),
    };
    assert.equal(probes.miss.count, 0);
    assert.equal(probes.sparse.count, 30);
    db.close(); db = undefined;
    ledger.close(); ledger = undefined;
    return { candidate, writeMs, plan, probes, bytes: statSync(file).size };
  } finally { db?.close(); ledger?.close(); rmSync(root, { recursive: true, force: true }); }
}
// Reverse order for a second pair. All four data files are rebuilt.
for (const candidate of [false, true, true, false]) console.log(JSON.stringify(measure(candidate)));
