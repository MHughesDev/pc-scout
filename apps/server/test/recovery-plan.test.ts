import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { weeklyStatus } from '../src/market/schedule.js';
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
    ['attempted', at + 1], ['lastVerified', at + 2], ['next', at + 3], ['next', NaN],
    ['retryAfter', NaN], ['publisherBusyUntil', -1]] as const) {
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

test('one, seven and thirty missed UTC days separate overwrites, unconfirmed intervals and sealed dates', () => {
  const date = (delta: number) => new Date(at + delta * dayMs).toISOString().slice(0,10);
  for (const missed of [1, 7, 30]) {
    const editions = [{ date: date(-missed - 1) }, { date: date(0) }];
    const daily = recoveryPlan({ source: 'catalog', editions }, timing, at);
    assert.equal(daily.lost.length, missed);
    assert.ok(daily.lost.every(item => item.kind === 'overwritten' && !item.candidate));
    assert.equal(daily.due, 0);
    const future = recoveryPlan({ source: 'catalog', editions }, timing, at + dayMs);
    assert.ok(future.intervals.some(item => item.kind === 'unpublished'));
    const sealed = recoveryPlan({ source: 'storage', editions }, timing, at);
    assert.equal(sealed.intervals.filter(item => item.kind === 'unknown').length, missed);
    assert.equal(sealed.due, 0);
  }
});

const revision = 'd'.repeat(40);
function weekFixture(week: string, first: string) {
  const dates = Array.from({ length: 8 }, (_, i) => new Date(Date.parse(first) + i * dayMs).toISOString().slice(0,10));
  const shared = {
    dataset: 'Pricify weekly PC hardware prices', license: 'CC BY 4.0', attribution: 'Pricify (pricify.ai)',
    from: first, to: dates[6], generated: dates[7] + 'T10:00:00Z', week,
  };
  const docs = ['cpu','hdd','psu','rams','rtx','ssd','vga','ecc','motherboards','pccase'].map((name, i) => ({
    ...shared, site: name + '.live', currency: 'USD', timezone: 'America/New_York',
    products: [{
      product_id: 980001 + i, name: 'Synthetic memory', maker: 'Lab', part_number: 'KIT', upc: null,
      category: ['cpu','hdd','psu','ram','gpu','ssd','gpu','ram','mobo','case'][i],
      url: 'https://' + name + '.live/part', typical_price_end: 20, week_close: 20, prev_week_close: null,
      daily: dates.slice(0,7).map(date => ({ date, low: 20, low_store: 'Test', retailers_in_stock: 1 })),
    }],
  }));
  const path = (site: string) => 'json/' + site + '.json';
  const manifest = {
    ...shared, files: { json: Object.fromEntries(docs.map(d => [d.site, path(d.site)])) },
    sites: Object.fromEntries(docs.map(d => [d.site, { products: 1 }])),
    sha256: Object.fromEntries(docs.map(d => [path(d.site), createHash('sha256').update(JSON.stringify(d)).digest('hex')])),
  };
  return { docs, manifest };
}

test('interrupted weekly recovery resumes at the missing edition and cached input cannot advance verification', async t => {
  let now = Date.UTC(2027, 0, 26, 16);
  t.mock.method(Date, 'now', () => now);
  const root = mkdtempSync(join(tmpdir(), 'scout-missing-weeks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = (week: string, from: string) => writeFileSync(join(root, week + '.json'),
    JSON.stringify({ revision, documents: weekFixture(week, from).docs }));
  install('2027-W02', '2027-01-11');
  const pending = join(root, '.pending-old');
  writeFileSync(pending, 'interrupted');
  const first = weekFixture('2027-W01', '2027-01-04');
  const second = weekFixture('2026-W53', '2026-12-28');
  let pins = 0, interrupt = true;
  const request: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.origin === 'https://api.github.com') { pins++; return Response.json({ object: { sha: revision } }); }
    const parts = url.pathname.split(revision + '/data/')[1]!;
    const record = parts.startsWith('2027/W01/') ? first : second;
    assert.ok(parts.startsWith(record.manifest.week.replace('-', '/') + '/'));
    if (record === second && interrupt) {
      return new Response(null, { status: 429, headers: { 'Retry-After': '7200' } });
    }
    const headers = interrupt ? undefined : { Age: '600' };
    if (parts.endsWith('manifest.json')) return Response.json(record.manifest, { headers });
    return Response.json(record.docs.find(d => parts.endsWith('/' + d.site + '.json'))!, { headers });
  };
  const pass = async () => (await acquire(selection(['--recover=weekly'])!, { root, request, now: () => now })).reports[0]!;
  const failed = await pass();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.requests, 13);
  assert.deepEqual(failed.newlyVisibleDates, ['2027-01-04']);
  assert.equal(weeklyStatus(root, now).remaining, 1);
  assert.equal(pins, 1);
  assert.ok(readdirSync(root).includes('2027-W01.json'));
  assert.ok(!readdirSync(root).includes('2026-W53.json'));
  assert.equal(readFileSync(pending, 'utf8'), 'interrupted');
  now += 3_600_000;
  assert.equal((await pass()).requests, 0);
  interrupt = false;
  now += 3_600_000;
  const resumed = await pass();
  assert.equal(resumed.requests, 12);
  assert.equal(resumed.status, 'cached');
  assert.deepEqual(resumed.newlyVisibleDates, ['2026-12-28']);
  assert.equal(weeklyStatus(root, now).succeeded, null);
  now += dayMs;
  const again = await pass();
  assert.equal(again.requests, 0);
  assert.deepEqual(again.newlyVisibleDates, []);
  assert.equal(pins, 2);
  assert.equal(weeklyStatus(root, now).succeeded, null);
});
