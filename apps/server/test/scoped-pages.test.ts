import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../src/inventory/database.js';
import { inventoryExtensions } from '../src/inventory/extensions.js';
import { pageLifetime, pageSchema, scopedPage } from '../src/saved/pages.js';

const now = 1_800_000_000_000;
function fixture(t: TestContext) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  db.exec(pageSchema);
  db.exec("INSERT INTO saved_searches VALUES('q','local',1,1,'test','{}',60,1,NULL,0,NULL,'scheduled',NULL,NULL)");
  let secret = 'mock-credential';
  const adapter = { provider: 'offline', credential: () => secret };
  const resume = (at = now) => scopedPage(db, 'q', 'offline', at, adapter)!;
  return { db, resume, adapter, rotate: () => { secret = 'replacement'; } };
}

test('continuations bind provider, revision, current credentials, numeric key and an unexpired clock', t => {
  const { db, resume, adapter, rotate } = fixture(t);
  const first = resume();
  assert.equal(first.first, 1);
  assert.equal(scopedPage(db, 'q', 'offline', now), undefined);
  assert.equal(scopedPage(db, 'q', 'other', now, adapter), undefined);
  db.prepare("INSERT INTO scheduled_pages_v2 VALUES('q','offline',1,?,2,8,43,?)").run(first.binding, now);
  assert.equal(resume().first, 2);
  assert.equal(resume().stable.after, 43);
  assert.equal(resume(now - 1).first, 1);
  assert.equal(resume(now + pageLifetime + 1).first, 1);
  assert.ok(inventoryExtensions(db, 'all').includes('scheduled_pages_v2'));
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM scheduled_pages_v2').all()), /mock-credential|https/);
  rotate();
  assert.equal(resume().first, 1);
  db.exec("UPDATE saved_searches SET revision=2 WHERE id='q'");
  assert.equal(db.prepare('SELECT 1 FROM scheduled_pages_v2').get(), undefined);
});

import { collectPages } from '../../../packages/providers/src/runtime/pages.js';
import { savePage } from '../src/saved/pages.js';
import { transaction } from '../src/inventory/database.js';

function record(db: ReturnType<typeof openDatabase>, id = 'run') {
  db.prepare("INSERT INTO runs VALUES(?,10,20,'completed','part',1)").run(id);
  db.prepare("INSERT INTO provider_runs VALUES(?,'offline','done',1,10,2,2,0,0)").run(id);
  db.prepare("INSERT INTO provider_quality VALUES(?,'offline',1,0,2,0,0,0,2,0,0,0,2,0,1,0,'{}')").run(id);
}

async function read(page: ReturnType<ReturnType<typeof fixture>['resume']>, ids: number[], total = 4) {
  let partial = false;
  const context = { now: () => now, budgetMs: 10, limit: 2, signal: new AbortController().signal,
    progress: ({ phase }: { phase: string }) => { partial ||= phase === 'partial'; } };
  const rows = await collectPages(context as never, async n => ({
    confirmedPage: true, totalPages: total, hasMore: n < total,
    items: ids.map(id => ({ externalId: String(id), title: 'test', url: 'https://example.com' })),
  }), page);
  return { partial, count: rows.length };
}

test('numeric adapter withholds repeat, reordering and moved boundaries without advancing coverage', async t => {
  const { db, resume, adapter } = fixture(t);
  const first = resume();
  assert.deepEqual(await read(first, [1, 2]), { partial: true, count: 2 });
  assert.deepEqual(first.stable.ids, [2]);
  const job = { searchId: 'q', provider: 'offline', runId: 'run', page: first };
  assert.throws(() => transaction(db, () => {
    record(db);
    savePage(db, job, now, adapter);
    assert.equal(resume().first, 2);
    throw Error('interrupted');
  }), /interrupted/);
  assert.equal(resume().first, 1);
  transaction(db, () => { record(db); savePage(db, job, now, adapter); });
  for (const [ids, total] of [[[2, 3], 4], [[4, 3], 4], [[3, 4], 5]] as const) {
    const page = resume();
    assert.equal(page.first, 2);
    assert.deepEqual(await read(page, [...ids], total), { partial: true, count: 0 });
    assert.equal(page.stable.withheld, 1);
    assert.equal(page.next, 1);
    if (ids[0] === 2) assert.equal(page.stable.repeated, 1);
  }
});

test('cached, rejected, mismatched and credential-switched batches cannot advance an offset', async t => {
  const { db, resume, adapter, rotate } = fixture(t);
  const page = resume();
  await read(page, [10, 20]);
  const job = { searchId: 'q', provider: 'offline', runId: 'run', page };
  record(db);
  for (const sql of ['UPDATE provider_quality SET cache_hits=1', 'UPDATE provider_runs SET rejected=1',
    'UPDATE provider_runs SET observed=1', 'UPDATE provider_quality SET normalization_rejected=1']) {
    db.exec('BEGIN');
    db.exec(sql);
    savePage(db, job, now, adapter);
    assert.equal(resume().first, 1);
    db.exec('ROLLBACK');
  }
  rotate();
  savePage(db, job, now, adapter);
  assert.equal(db.prepare('SELECT 1 FROM scheduled_pages_v2').get(), undefined);
});

test('second adapter resumes only contiguous confirmed pages, remaining partial even at the end', async t => {
  const { db, resume, adapter } = fixture(t);
  const newIds = [];
  const starts = [];
  for (let slice = 0; slice < 3; slice++) {
    const page = resume();
    starts.push(page.first);
    const result = await read(page, [slice * 2 + 1, slice * 2 + 2], 3);
    assert.equal(result.partial, true);
    assert.equal(page.stable.confirmed, 1);
    newIds.push(...page.stable.ids);
    transaction(db, () => {
      const runId = 'slice-' + slice;
      record(db, runId);
      savePage(db, { searchId: 'q', provider: 'offline', runId, page }, now, adapter);
    });
  }
  assert.deepEqual(starts, [1, 2, 3]);
  assert.deepEqual(newIds, [2, 2, 2]);
  assert.equal(resume().first, 1);
  assert.equal(db.prepare('SELECT 1 FROM scheduled_pages_v1').get(), undefined);
});
