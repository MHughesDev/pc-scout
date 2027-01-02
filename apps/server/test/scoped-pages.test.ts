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
