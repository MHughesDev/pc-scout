import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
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
