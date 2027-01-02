import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquire, selection } from '../src/market/acquire.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recoveryPlan, recoveredDates } from '../src/market/recovery-plan.js';
import { dayMs } from '../src/market/daily-state.js';

const at = Date.UTC(2027, 0, 1, 18);
const timing = { attempted: null, next: 0, retryAfter: null };
const missing = {
  source: 'weekly' as const, editions: [{ date: '2026-11-09', absent: 3 }, { date: '2026-12-21', status: 'revised' }],
  missingWeeks: ['2026-W47','2026-W48','2026-W49','2026-W50','2026-W51'],
};

test('PC-159 supplies eligible whole weeks, withholds absent cells and revisions and limits each pass', () => {
  const plan = recoveryPlan(missing, timing, at);
  assert.deepEqual(plan.queue.map(x => x.week), ['2026-W51','2026-W50','2026-W49']);
  assert.equal(plan.deferred, 2);
  assert.ok(plan.intervals.some(item => item.kind === 'absent_cell'));
  assert.ok(plan.intervals.some(item => item.kind === 'revision'));
  const changed = { ...missing, editions: [...missing.editions, { date: '2026-12-14' }] };
  assert.deepEqual(recoveredDates(missing, changed, plan, at), ['2026-12-14']);
  assert.deepEqual(recoveredDates(changed, changed, plan, at), []);
  assert.deepEqual(recoveredDates(missing, { ...changed, incomplete: true }, plan, at), []);
  assert.equal(recoveryPlan(missing, timing, at + 200 * dayMs).due, 0);
});

test('durable pauses, invalid or reversed clocks and incomplete calendars suppress dispatch', () => {
  for (const [key, value] of [['retryAfter', at + 1], ['publisherBusyUntil', at + 1],
    ['attempted', at + 1], ['lastVerified', at + 2], ['next', at + 3], ['next', NaN]] as const) {
    assert.equal(recoveryPlan(missing, { ...timing, [key]: value }, at).due, 0);
  }
  assert.equal(recoveryPlan({ ...missing, incomplete: true }, timing, at).reason, 'incomplete_manifest');
  const ids = { source: 'identifiers' as const, editions: [{ date: '2026-12-30' }], through: '2027-01-01' };
  assert.equal(recoveryPlan(ids, timing, at).due, 1);
  assert.equal(recoveryPlan(ids, timing, at + dayMs).due, 0);
});

test('recovery cannot widen selection or contact a publisher for a missing price or unconfirmed tail', async t => {
  const root = mkdtempSync(join(tmpdir(), 'scout-recovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const settings = { root, now: () => at + dayMs, request: async () => assert.fail('unexpected traffic') };
  assert.equal(selection(['--recover=all']), undefined);
  assert.equal(selection(['--recover=catalog,catalog']), undefined);
  assert.equal(selection(['--recovery-plan=weekly','--run=catalog']), undefined);
  const preview = await acquire(selection(['--recovery-plan=weekly'])!, settings);
  assert.equal(preview.reports[0]?.status, 'local');
  assert.equal(preview.reports[0]?.recovery.due, 0);
  const run = await acquire(selection(['--recover=histories'])!, settings);
  assert.equal(run.reports[0]?.status, 'deferred');
  assert.equal(run.reports[0]?.requests, 0);
  assert.deepEqual(run.reports[0]?.newlyVisibleDates, []);
  assert.deepEqual(readdirSync(root), []);
});
