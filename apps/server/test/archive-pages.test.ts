import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { enrollInventory, publish, publishPaged, readManifest, recover } from '../src/inventory/archive.js';
import { openDatabase } from '../src/inventory/database.js';

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
function sample(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-paged-'));
  const old = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (old === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = old;
    rmSync(root, { recursive: true, force: true });
  });
  const witness = join(root, 'witness'), db = join(root, 'inventory.sqlite');
  const store = join(root, 'objects'), dest = join(root, 'restored');
  for (const dir of [store, join(root,'market/data'), join(root,'energy/data')]) mkdirSync(dir, { recursive: true });
  const file = 'market/data/2027-W01.json';
  const input = Buffer.alloc(2 * 1024 * 1024 + 71, 65);
  input.write('last part', input.length - 9);
  writeFileSync(join(root, file), input);
  writeFileSync(join(root, 'energy/data/manifest.json'), '');
  openDatabase(db).close();
  process.env.PC_SCOUT_ARCHIVE_WITNESS = witness;
  enrollInventory(db);
  const latest = () => {
    const conn = new DatabaseSync(witness, { readOnly: true });
    try { return String(conn.prepare('SELECT latest FROM authority').get()?.latest); } finally { conn.close(); }
  };
  const save = (limits = {}) => publish(db, store, undefined, root, limits);
  return { root, store, dest, witness, db, save, latest, file, input };
}

test('v1 stops at file and manifest budgets, preserving its earlier witnessed release', t => {
  const { save, latest, store, dest, file, input } = sample(t);
  const old = save();
  assert.throws(() => save({ fileBlocks: 2 }), /Oversized/);
  assert.throws(() => save({ manifestBytes: 100 }), /budget/);
  assert.throws(() => save({ fileBlocks: 150_001 }), /limit/);
  assert.throws(() => save({ manifestBytes: Infinity }), /limit/);
  assert.equal(latest(), old.id);
  assert.equal(recover(store, dest).files, 3);
  assert.equal(hash(readFileSync(join(dest, 'published', file))), hash(input));
});

const object = (store: string, id: string) =>
  JSON.parse(gunzipSync(readFileSync(join(store, id + '.gz'))).toString('utf8'));

test('a bounded v2 root can reference a multi-page file and refuses incomplete publication', t => {
  const { root, db, store, save, latest } = sample(t);
  const first = save();
  assert.throws(() => publishPaged(db, store, undefined, root, { pageBytes: 32 }), /budget/);
  assert.equal(first.id, latest());
  const next = publishPaged(db, store, undefined, root, { pageBlocks: 1 });
  assert.equal(next.version, 2);
  assert.equal(next.pages, 4);
  const manifest = object(store, next.id);
  const pageIds = manifest.files[1].pages;
  assert.equal(pageIds.length, 3);
  const files = readManifest(store, next.id, manifest).files;
  assert.equal([...files[1]!.blocks].length, 3);
  writeFileSync(join(store, pageIds[1] + '.gz'), 'broken');
  assert.throws(() => publishPaged(db, store, undefined, root, { pageBlocks: 1 }));
  assert.equal(latest(), next.id);
});

test('v2 round-trip validates original bytes and table counts, then can republish v1', t => {
  const { root, db, store, dest, save, input, file } = sample(t);
  const start = performance.now();
  const release = publishPaged(db, store, undefined, root, { pageBlocks: 1 });
  const recovered = recover(store, dest);
  assert.equal(recovered.version, 2);
  assert.equal(recovered.pages, 4);
  assert.deepEqual(recovered.inventory, release.inventory);
  assert.equal(hash(readFileSync(join(dest, 'published', file))), hash(input));
  assert.equal(statSync(join(dest,'published/energy/data/manifest.json')).size, 0);
  t.diagnostic(JSON.stringify({ bytes: release.bytes, pages: recovered.pages,
    compressed: readdirSync(store).reduce((n, f) => n + statSync(join(store, f)).size, 0),
    peakRssKiB: process.resourceUsage().maxRSS, elapsedMs: performance.now() - start }));
  save();
  assert.equal(recover(store, join(root, 'v1')).version, 1);
});

test('malformed directories, page order, duplicate paths, cycles and missing objects block recovery', t => {
  const { root, db, store, dest, witness } = sample(t);
  const release = publishPaged(db, store, undefined, root, { pageBlocks: 1 });
  const put = (bytes: Buffer) => {
    const key = hash(bytes);
    writeFileSync(join(store, key + '.gz'), gzipSync(bytes));
    return key;
  };
  const original = object(store, release.id);
  const page = object(store, original.files[1].pages[0]);
  const malformed = [
    (m: any) => m.version = 3,
    (m: any) => m.files.push(m.files[1]),
    (m: any) => m.files[1].path = 'published/../private',
    (m: any) => m.files[1].pages.reverse(),
    (m: any) => m.files[1].pages[0] = m.files[1].pages[1],
    (m: any) => m.files[1].pages[0] = 'a'.repeat(64),
    (m: any) => m.files[1].pages[0] = put(Buffer.alloc(1024 * 1024 + 1)),
    (m: any) => m.files[1].pages[0] = put(Buffer.from(JSON.stringify({ ...page, next: m.files[1].pages[0] }))),
    (m: any) => m.files[1].pages[0] = put(Buffer.from(JSON.stringify({ ...page, blocks: ['b'.repeat(64)] }))),
    (m: any) => m.files[1].pages.pop(),
  ];
  for (const edit of malformed) {
    const m = structuredClone(original);
    edit(m);
    const conn = new DatabaseSync(witness);
    try { conn.prepare('UPDATE authority SET latest=?').run(put(Buffer.from(JSON.stringify(m)))); }
    finally { conn.close(); }
    assert.throws(() => recover(store, dest));
    assert.throws(() => statSync(dest));
  }
});
