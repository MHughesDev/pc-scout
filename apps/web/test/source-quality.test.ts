import assert from 'node:assert/strict';
import test from 'node:test';
import { attemptRate, usableTrend } from '../src/lib/source-quality.js';

test('a missing window is distinct from a measured zero', () => {
  const missing = { usableRuns: 0, attempts: 0 };
  const empty = { usableRuns: 0, attempts: 4 };
  assert.equal(attemptRate(0, 0), 'No attempts');
  assert.equal(attemptRate(0, 4), '0/4 (0%)');
  assert.match(attemptRate(1, 4000), /\(<1%\)$/);
  assert.match(attemptRate(3999, 4000), /\(>99%\)$/);
  assert.equal(usableTrend(missing, empty), 'No comparison');
  assert.equal(usableTrend(empty, missing), 'No comparison');
});

test('usable trend compares unrounded rates in percentage points', () => {
  const current = { usableRuns: 1, attempts: 3 };
  const before = { usableRuns: 2, attempts: 8 };
  assert.equal(attemptRate(1, 3), '1/3 (33%)');
  assert.equal(usableTrend(current, before), 'Up 8.3 pp');
  assert.equal(usableTrend(before, current), 'Down 8.3 pp');
  assert.equal(usableTrend(before, { usableRuns: 1, attempts: 4 }), 'Unchanged');
  assert.equal(usableTrend({ usableRuns: 1, attempts: 4000 }, { usableRuns: 0, attempts: 2 }), 'Up <0.1 pp');
});
