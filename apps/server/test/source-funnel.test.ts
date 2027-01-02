import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from '../src/inventory/ledger.js';
import { at, run, sources } from './valuation-fixture.js';

test('zero-match, partial, cache and duplicate outcomes use separate accounting and rollback with the run', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  const partial = run('partial');
  const first = partial.providers[0]!;
  Object.assign(first, { truncated: true, kept: 0, postFiltered: 1,
    display: { unique: 1, duplicateIds: 0, visible: 0, grouped: 0, omitted: 0 } });
  Object.assign(first.quality!, { requests: 3, successfulRequests: 2, retryRequests: 1 });
  ledger.record(partial);
  assert.equal(ledger.record(partial).status, 'replay');
  const cached = run('cached');
  cached.providers[0]!.quality!.cacheHits = 1;
  ledger.record(cached);
  assert.throws(() => ledger.record(run('rollback'), undefined, undefined, () => { throw Error('rollback'); }));
  const read = () => ledger.quality(1, at + 5).providers[0]!.current;
  const { funnel: f } = read();
  assert.deepEqual([read().attempts, read().observed, read().partial, f.httpMeasured, f.httpOk], [2, 1, 1, 3, 2]);
  assert.deepEqual([f.displaySupport, f.uniqueIds, f.visibleRows, f.completeNetwork, f.retries, f.cacheHolds], [1, 1, 0, 0, 1, 1]);
  assert.equal(f.extractionGap + f.normalizationGap + f.storageGap + f.displayGap!, 0);
  const mismatch = run('mismatch');
  mismatch.providers[0]!.display = { unique: 1, duplicateIds: 0, visible: 0, grouped: 0, omitted: 0 };
  ledger.record(mismatch);
  assert.equal(read().funnel.displayGap, 1);
  assert.equal(read().unreconciled, 1);
});
