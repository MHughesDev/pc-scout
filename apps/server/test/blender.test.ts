import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { localServer } from '../src/access.js';
import { auditBlender } from '../src/benchmarks/blender-audit.js';
import { registerBlender } from '../src/benchmarks/blender.js';

test('full archive is optional and no fallback invents submissions', async t => {
  const app = localServer();
  t.after(() => app.close());
  registerBlender(app, '');
  assert.deepEqual((await app.inject('/api/benchmarks/blender')).json(), { available: false });
});

test('a partial checkpoint stays hidden, a complete release pages cohorts and reconciles the sample by ID', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-test-blender-'));
  const file = join(root, 'test.sqlite');
  const app = localServer();
  t.after(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });
  registerBlender(app, file);
  const get = (query = '') => app.inject('/api/benchmarks/blender?' + query);
  assert.equal((await get()).statusCode, 503);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA application_id=0x50434258;
    CREATE TABLE release(id,format,sha256,published,scanned,eligible,complete);
    INSERT INTO release VALUES(1,1,'${'b'.repeat(64)}','2026-01-02',40,33,0);
    CREATE TABLE runs(uid TEXT PRIMARY KEY,device,version,platform,backend,utc,score,monster,junkshop,classroom);
    CREATE TABLE cohorts(device,version,platform,backend,submissions,monster,junkshop,classroom,lowest,average,highest);`);
  const sample = JSON.parse(readFileSync(new URL('../../web/src/data/blender-sample.json', import.meta.url), 'utf8'));
  const insert = db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,10,20,30)');
  insert.run(...sample.rows[0]);
  insert.run(...sample.rows[1].slice(0, 6), 0.01);
  for (let i = 0; i < 31; i++) insert.run('id' + i, 'Test ' + i, '4.0.0', 'Linux', 'CPU', '2023-01-01T10:02Z', 60);
  db.exec(`INSERT INTO cohorts SELECT device,version,platform,backend,count(*),avg(monster),avg(junkshop),avg(classroom),
    min(score),avg(score),max(score) FROM runs GROUP BY device,version,platform,backend`);
  assert.equal((await get()).statusCode, 503);
  db.exec('UPDATE release SET complete=1,eligible=34');
  assert.equal((await get()).statusCode, 503);
  db.exec('UPDATE release SET eligible=33');
  db.close();
  const page = (await get('q=test')).json();
  assert.equal(page.total, 31);
  assert.equal(page.items.length, 30);
  assert.deepEqual(page.comparison, { sampleDate: sample.date, sample: 2000, shared: 2, identical: 1, changed: 1,
    sampleOnly: 1998, releaseOnly: 31, sameArchive: false });
  const audit = await auditBlender(file);
  assert.equal(audit.pages, 2);
  assert.equal(audit.submissions, 33);
  assert.deepEqual(audit.workloads, { monster:33, junkshop:33, classroom:33 });
  assert.equal(audit.excluded,7);
  assert.deepEqual(audit.comparison,page.comparison);
  assert.ok(!JSON.stringify(audit).includes(sample.rows[0][0]));
  const last = (await get('q=test&offset=30')).json();
  assert.equal(last.items.length, 1);
  assert.equal(last.items[0].classroom, 30);
  assert.ok(!page.items.some(r => r.device === last.items[0].device));
  assert.equal((await get('q=%25')).json().total, 0);
  assert.equal((await get('offset=-1')).statusCode, 400);
  assert.equal((await get('q=' + 'a'.repeat(101))).statusCode, 400);
});
