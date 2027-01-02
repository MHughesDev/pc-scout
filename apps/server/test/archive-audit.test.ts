import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { approvedRelease, auditArchive, historicalReferences, inspectBlocks } from '../src/inventory/archive-audit.js';
import { enrollInventory, publish, publishPaged } from '../src/inventory/archive.js';
import { openDatabase } from '../src/inventory/database.js';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-audit-'));
  const witness = join(root, 'authority'), store = join(root, 'objects'), db = join(root, 'test.sqlite');
  const prior = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (prior === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = prior;
    rmSync(root, { recursive: true, force: true });
  });
  openDatabase(db).close();
  process.env.PC_SCOUT_ARCHIVE_WITNESS = witness;
  enrollInventory(db);
  for (const dir of [store, join(root, 'market/data'), join(root, 'energy/data')]) mkdirSync(dir, { recursive: true });
  for (const file of ['market/data/2027-W01.json','energy/data/manifest.json']) writeFileSync(join(root, file), 'same');
  const save = () => publish(db, store, undefined, root);
  function change(sql: string, ...values: string[]) {
    const conn = new DatabaseSync(witness);
    try { conn.prepare(sql).run(...values); } finally { conn.close(); }
  }
  return { store, root, witness, save, change };
}

test('only a separately witnessed current manifest qualifies, without new files or writes', t => {
  const { store, root, witness, save, change } = setup(t);
  assert.throws(() => approvedRelease(store));
  const release = save();
  const before = readFileSync(witness), entries = readdirSync(root);
  assert.equal(approvedRelease(store).logicalBytes, release.bytes);
  assert.deepEqual(readFileSync(witness), before);
  assert.deepEqual(readdirSync(root), entries);
  assert.throws(() => approvedRelease(root));
  change('UPDATE authority SET epoch=epoch+1');
  assert.throws(() => approvedRelease(store));
  change('UPDATE authority SET latest=NULL');
  assert.throws(() => approvedRelease(store));
  rmSync(witness);
  assert.throws(() => approvedRelease(store));
  assert.deepEqual(readdirSync(root), entries.filter(n => n !== 'authority'));
});

test('even a matching digest cannot authorize duplicate paths, invalid totals or traversal', t => {
  const { store, save, change } = setup(t);
  const release = save();
  const original = gunzipSync(readFileSync(join(store, release.id + '.gz'))).toString();
  for (const edit of [(m: any) => m.files.push(m.files[1]), (m: any) => m.files[1].path = 'published/../file',
    (m: any) => m.inventory.counts.offers = -1, (m: any) => m.files[0].blocks[0] = '../obj',
    (m: any) => m.version = 9]) {
    const m = JSON.parse(original);
    edit(m);
    const bytes = Buffer.from(JSON.stringify(m)), id = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(join(store, id + '.gz'), gzipSync(bytes));
    change('UPDATE authority SET latest=?', id);
    assert.throws(() => approvedRelease(store));
  }
});

test('shared blocks count once, interrupted and unrelated objects remain untouched', t => {
  const { store, save } = setup(t);
  const release = save();
  writeFileSync(join(store, '.incomplete-temp'), '12345');
  mkdirSync(join(store, '.snapshot-temp'));
  writeFileSync(join(store, 'a'.repeat(64) + '.gz'), '123');
  writeFileSync(join(store, 'unrelated'), '12');
  const before = readdirSync(store).map(n => n.startsWith('.snapshot') ? null : readFileSync(join(store,n)));
  const { report } = inspectBlocks(store, approvedRelease(store));
  assert.equal(report.logicalBytes, release.bytes);
  assert.equal(report.references, 3);
  assert.equal(report.reachableBlocks, 2);
  assert.equal(report.sharedBlocks, 1);
  assert.equal(report.verifiedBlocks, 2);
  assert.deepEqual(report.unknown, { files: 1, bytes: 2 });
  assert.deepEqual(report.incomplete, { files: 2, bytes: 5 });
  assert.deepEqual(report.unreferenced, { files: 1, bytes: 3 });
  assert.equal(report.uncertainBytes, 10);
  assert.equal(report.unmeasuredEntries, 1);
  assert.deepEqual(readdirSync(store).map(n => n.startsWith('.snapshot') ? null : readFileSync(join(store,n))), before);
});

test('missing, corrupted, over-inflated and mismatched objects fail once per distinct digest', t => {
  const { store, save } = setup(t);
  save();
  const release = approvedRelease(store);
  const path = join(store, release.manifest.files[1]!.blocks[0] + '.gz');
  rmSync(path);
  assert.equal(inspectBlocks(store, release).report.missingBlocks, 1);
  for (const data of [Buffer.from('garbage'), gzipSync('wrong'), gzipSync(Buffer.alloc(1024 * 1024 + 1))]) {
    writeFileSync(path, data);
    const { report } = inspectBlocks(store, release);
    assert.equal(report.invalidBlocks, 1);
    assert.equal(report.uncertainBytes, data.length);
  }
  writeFileSync(path, gzipSync('same'));
  release.manifest.files[1]!.bytes++;
  assert.equal(inspectBlocks(store, release).report.lengthFailures, 1);
});

test('redacted results fail closed when the deletion epoch or current manifest changes during inspection', t => {
  const { store, witness, save, change } = setup(t);
  assert.equal(auditArchive(store).status, 'unavailable');
  const { id } = save();
  const clean = auditArchive(store);
  assert.equal(clean.status, 'verified');
  assert.equal(clean.reclamationAllowed, false);
  const changed = auditArchive(store, () => writeFileSync(join(store, 'private-name'), 'secret'));
  assert.equal(changed.status, 'store-changed');
  const review = auditArchive(store);
  assert.equal(review.status, 'review');
  assert.equal(review.reclamationAllowed, false);
  const revoked = auditArchive(store, () => change('UPDATE authority SET epoch=epoch+1,latest=NULL'));
  assert.deepEqual(revoked, { status: 'authority-changed', reclamationAllowed: false, report: null });
  for (const secret of [store, witness, id, 'private-name', 'secret']) {
    assert.equal(JSON.stringify([clean, changed, review, revoked]).includes(secret), false);
  }
});

test('damaged releases and unknown witness state cannot authorize reclamation or create sidecars', t => {
  const { store, witness, save, root } = setup(t);
  save();
  const block = approvedRelease(store).manifest.files[1]!.blocks[0]!;
  rmSync(join(store, block + '.gz'));
  assert.equal(auditArchive(store).status, 'damaged');
  writeFileSync(witness + '-wal', 'held');
  const files = readdirSync(root);
  assert.equal(auditArchive(store).status, 'unavailable');
  assert.deepEqual(readdirSync(root), files);
  assert.equal(readFileSync(witness + '-wal', 'utf8'), 'held');
});

test('v2 pages are reachable and held v1 manifests protect their complete object set', t => {
  const { store, root, save } = setup(t);
  const prior = save();
  const protectedFiles = readdirSync(store).sort();
  const current = publishPaged(join(root, 'test.sqlite'), store, undefined, root, { pageBlocks: 1 });
  const release = approvedRelease(store);
  assert.deepEqual([...historicalReferences(store, prior.id, release)].sort(), protectedFiles);
  const audit = auditArchive(store);
  assert.equal(audit.status, 'review');
  assert.equal(audit.report?.unreferenced.files, 1);
  assert.equal(audit.report?.pages, 3);
  assert.equal(audit.report?.reachableBlocks, 2);
  assert.equal(audit.report?.sharedBlocks, 1);
  assert.ok(audit.report!.pageStoredBytes > 0);
  const { reached } = inspectBlocks(store, release);
  assert.equal(reached.size, 6);
  assert.equal([...release.manifest.files[0]!.blocks].length, 1);
  assert.equal(current.id, release.state.latest);
  rmSync(join(store, release.manifest.pages[0] + '.gz'));
  assert.equal(auditArchive(store).status, 'unavailable');
});
