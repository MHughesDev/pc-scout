import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { forgetOffer } from '../src/inventory/maintenance.js';
import { run, at, sources } from './valuation-fixture.js';
import { sample } from './benchmark-fixture.js';

test('licensed tests import atomically and reject ambiguous matches, secrets, impossible data and replays with changes', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  book.record(run('a'));
  for (const patch of [
    { verifiedVariant: false }, { productKey: 'gtin:123' }, { kind: 'pc' }, { productId: 2 },
    { licensed: false }, { license: '' }, { source: 'https://host.example/t?key=abc' },
    { source: 'https://name@host.example/t' }, { source: 'javascript:alert(1)' },
    { attribution: '' }, { authorization: 'secret' }, { testedMs: at + 1 },
    { samples: 0 }, { evidence: 'estimated' }, { score: Number.NaN }, { score: 0 },
  ]) assert.throws(() => book.benchmarks.record([{ ...sample(), ...patch }], at));
  assert.throws(() => book.benchmarks.record([sample(), sample({ score: 41 })]));
  assert.deepEqual(book.benchmarks.workloads(), []);
  assert.deepEqual(book.benchmarks.record([sample(), sample()]), { added: 1, replayed: 1 });
  assert.deepEqual(book.benchmarks.workloads(), [{ workload: 'Synthetic test', samples: 1 }]);
});

test('benchmark evidence survives backup and restore and follows product retirement', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scout-benchmark-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'test.sqlite');
  const restored = join(dir, 'copy.sqlite');
  const snapshot = join(dir, 'backup.sqlite');
  const ledger = new Ledger(db, sources);
  try { ledger.record(run('a')); ledger.benchmarks.record([sample()]); } finally { ledger.close(); }
  backupInventory(db, snapshot);
  restoreInventory(snapshot, restored);
  const reopened = new Ledger(restored, sources);
  try {
    assert.equal(reopened.benchmarks.record([sample()]).replayed, 1);
    const file = openDatabase(restored);
    try { forgetOffer(file, 1, 1, () => {}); } finally { file.close(); }
    assert.deepEqual(reopened.benchmarks.workloads(), []);
  } finally { reopened.close(); }
});
