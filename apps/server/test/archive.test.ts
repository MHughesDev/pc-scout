import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { enrollInventory, publish, recover } from '../src/inventory/archive.js';
import { invalidateArchive } from '../src/inventory/archive-guard.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { forgetOffer } from '../src/inventory/maintenance.js';

function scenario(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'scout-private-'));
  const old = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (old) process.env.PC_SCOUT_ARCHIVE_WITNESS = old;
    else delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    rmSync(root, { recursive: true, force: true });
  });
  const file = join(root, 'test.sqlite'), witness = join(root, 'witness'), store = join(root, 'objects');
  const dest = join(root, 'new'), input = join(root, 'inputs'), updates = join(root, 'updates');
  for (const dir of [store, join(input, 'market/data'), join(input, 'energy/data'), join(updates,'catalog')]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(input, 'market/data/2026-W52.json'), Buffer.alloc(2_200_000, 33));
  writeFileSync(join(input, 'energy/data/manifest.json'), 'fixture');
  writeFileSync(join(updates, 'catalog/2027-01-02.json'), 'edition');
  writeFileSync(join(updates, 'catalog/.catalog.sqlite'), 'private');
  const db = openDatabase(file);
  db.exec(`INSERT INTO runs VALUES('a',1,1,'completed','part',4);
    INSERT INTO offers(id,provider,external_id,first_ms,last_ms) VALUES(1,'p','a',1,1);
    INSERT INTO observations(id,offer_id,run_id,observed_ms,title,kind,format,amount,currency,snapshot)
      VALUES(1,1,'a',1,'sample','part','fixed',12,'USD','{}');
    UPDATE offers SET latest=1;
    INSERT INTO saved_searches(id,owner,revision,format,name,query,interval_min,enabled,status)
      VALUES('s','local',1,1,'name','{}',30,0,'paused');`);
  db.close();
  process.env.PC_SCOUT_ARCHIVE_WITNESS = witness;
  enrollInventory(file);
  return { file, store, dest, witness, root, input, save: () => publish(file, store, updates, input) };
}

test('bounded archive reuses objects, restores trusted table counts and includes only public release files', t => {
  const { save, file, store, dest, root } = scenario(t);
  assert.throws(() => recover(store, dest), /No current/);
  const first = save();
  const size = readdirSync(store).length;
  const second = save();
  assert.deepEqual(first.inventory, second.inventory);
  assert.equal(second.files, 4);
  assert.ok(readdirSync(store).length <= size + 1);
  assert.deepEqual(recover(store, dest).inventory, first.inventory);
  assert.throws(() => recover(store, dest), /unused/);
  assert.equal(readFileSync(join(dest, 'published/market/data/2026-W52.json')).length, 2_200_000);
  assert.deepEqual(readdirSync(join(dest, 'downloads/catalog')), ['2027-01-02.json']);
  assert.equal(readFileSync(join(dest, 'published/energy/data/manifest.json'),'utf8'), 'fixture');
  const copy = new Ledger(join(dest,'inventory.sqlite'),new Set());
  assert.equal(copy.summary()!.observations, 1);
  copy.close();
  const raw = join(root,'private.sqlite');
  backupInventory(file, raw);
  assert.throws(() => restoreInventory(raw, join(root,'restore.sqlite')), /guarded/);
});

test('offer and saved search erasure invalidate older releases and older enrolled raw copies', t => {
  const { file, store, dest, save, root } = scenario(t);
  const old = save();
  const raw = join(root,'backup.sqlite');
  backupInventory(file, raw);
  const db = openDatabase(file);
  forgetOffer(db,1,1);
  assert.throws(() => forgetOffer(db,1,1,() => { throw Error('cancelled'); }), /cancelled/);
  recover(store, join(root, 'preview'));
  forgetOffer(db,1,1,() => {});
  db.close();
  assert.throws(() => recover(store, dest), /No current/);
  assert.throws(() => openDatabase(raw), /Older/);
  const next = save();
  assert.notEqual(next.id,old.id);
  assert.equal(next.inventory.counts.observations, 0);
  const ledger = new Ledger(file, new Set());
  ledger.saved.delete('s',1);
  ledger.close();
  assert.throws(() => recover(store,dest), /No current/);
  save();
  assert.equal(recover(store,dest).inventory.counts.saved_searches,0);
});

test('missing and corrupt blocks fail before publication and interrupted refresh retains the previous release', t => {
  const { store, dest, save, input, root } = scenario(t);
  const first = save();
  rmSync(join(input, 'energy/data/manifest.json'));
  assert.throws(save, /Empty/);
  const object = readdirSync(store).find(name => name !== first.id + '.gz')!;
  const original = join(store, object), held = join(root, 'held');
  renameSync(original, held);
  assert.throws(() => recover(store, dest));
  writeFileSync(original, 'bad');
  assert.throws(() => recover(store, dest));
  rmSync(original);
  renameSync(held,original);
  assert.equal(recover(store,dest).files,4);
});

test('interruption between deletion barrier and inventory commit cannot roll back the witness', t => {
  const { store, file, dest, save } = scenario(t);
  save();
  const db = openDatabase(file);
  assert.throws(() => transaction(db, () => { invalidateArchive(db); throw Error('power loss'); }), /power loss/);
  db.close();
  assert.throws(() => recover(store,dest), /No current/);
  assert.throws(save,/Older/);
  assert.throws(() => openDatabase(file), /Older/);
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  assert.throws(() => openDatabase(file), /independent/);
});

test('ordinary compaction preserves the latest row but invalidates an older enrolled archive', async t => {
  const { file, store, dest, save } = scenario(t);
  const { compactHistory } = await import('../src/inventory/maintenance.js');
  const db = openDatabase(file);
  db.exec(`INSERT INTO runs VALUES('b',2,2,'completed','part',4);
    INSERT INTO observations(id,offer_id,run_id,observed_ms,title,kind,format,amount,currency,snapshot)
      VALUES(2,1,'b',2,'sample','part','fixed',12,'USD','{}');
    UPDATE offers SET latest=2,last_ms=2;`);
  assert.equal(save().inventory.counts.observations, 2);
  assert.equal(compactHistory(db,1,1,() => {}).removed, 1);
  db.close();
  assert.throws(() => recover(store, dest), /No current/);
  assert.equal(save().inventory.counts.observations, 1);
  assert.equal(recover(store,dest).inventory.counts.observations, 1);
});

test('archive includes reference releases added after enrollment and excludes raw device summaries', t => {
  const { store, dest, save, input } = scenario(t);
  const groups = ['components/data/usb/0.ids', 'energy/display-data/0.jsonl', 'market/hddhunt/index-data.json',
    'storage-models/data/NVMe.jsonl'];
  for (const path of groups) {
    const dir = join(input, path.slice(0, path.lastIndexOf('/')));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(input,path),'public');
    writeFileSync(join(dir,'raw.md'),'omitted');
  }
  assert.equal(save().files, 4 + groups.length);
  recover(store,dest);
  for (const path of groups) assert.equal(readFileSync(join(dest,'published',path),'utf8'),'public');
});

test('recovery carries US model data and attribution without locks, staging files or private settings', t => {
  const { store, dest, save, input, root } = scenario(t);
  const bundle = join(input, 'market/histories/data'), updates = join(root, 'updates/catalog/histories');
  mkdirSync(bundle, { recursive: true });
  mkdirSync(updates, { recursive: true });
  for (const file of ['gpu.json', 'README.md', 'private.json']) writeFileSync(join(bundle, file), file);
  for (const file of ['observations.json', '.catalog.sqlite', '.pending-id']) writeFileSync(join(updates, file), file);
  assert.equal(save().files, 7);
  recover(store, dest);
  assert.deepEqual(readdirSync(join(dest, 'published/market/histories/data')).sort(), ['README.md', 'gpu.json']);
  assert.deepEqual(readdirSync(join(dest, 'downloads/catalog/histories')), ['observations.json']);
});
