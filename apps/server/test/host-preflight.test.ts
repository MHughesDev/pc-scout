import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve, join } from 'node:path';
import { profile } from '../src/host/preflight.js';

const root = resolve('private');
const publication = { family: 'publication', channels: ['weekly'], grants: ['weekly'], root, reserveBytes: 1024 };
const saved = { family: 'saved', channels: ['schedules'], grants: ['schedules'], root, reserveBytes: 1024, database: join(root, 'ledger') };
const live = { PC_SCOUT_SCHEDULED: '1', PC_SCOUT_MODE: 'live' };
test('profiles limit channels, grants and environment without implicitly enabling workers', () => {
  assert.equal(profile(publication, {}), publication);
  assert.equal(profile(saved, live), saved);
  for (const bad of [{ channels: ['weekly', 'weekly'] }, { channels: ['*'] }, { channels: ['weekly,storage'] },
    { grants: [] }, { reserveBytes: 0 }, { database: 'typo' }, { root: '../dir' }]) {
    assert.throws(() => profile({ ...publication, ...bad }, {}));
  }
  assert.throws(() => profile(saved, {}), /disabled/);
  assert.throws(() => profile(saved, { ...live, PC_SCOUT_SOURCE_PER_HOUR: '0' }), /limits/);
  assert.throws(() => profile(publication, { PC_SCOUT_CATALOG_AUTO: '1' }), /automation/);
  assert.throws(() => profile(publication, live), /conflicting/);
  assert.throws(() => profile({ ...saved, witness: saved.database }, live));
});

import { chmodSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkHost } from '../src/host/preflight.js';
import { openDatabase } from '../src/inventory/database.js';
test('read-only inspection leaves a private, closed WAL installation untouched', { skip: process.platform !== 'linux' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'pc-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const database = join(root, 'ledger #1');
  const p = profile({ ...saved, root, database }, live);
  const disk = () => {};
  openDatabase(database).close();
  chmodSync(database, 0o600);
  const before = readdirSync(root);
  checkHost(p, disk);
  assert.deepEqual(readdirSync(root), before);
  assert.throws(() => checkHost(p), /temporary_root/);
  assert.throws(() => checkHost(p, () => { throw Error('reserve_exhausted'); }), /reserve/);
  assert.throws(() => checkHost(p, disk, null), /permissions_unknown/);
  writeFileSync(database + '-wal', '');
  assert.throws(() => checkHost(p, disk), /unsettled/);
  rmSync(database + '-wal');
  const link = join(root, 'link');
  symlinkSync(database, link);
  assert.throws(() => checkHost(profile({ ...saved, root, database: link }, live), disk), /unsafe/);
  const old = openDatabase(database);
  old.exec('pragma user_version=777');
  old.close();
  assert.throws(() => checkHost(p, disk), /bad_schema/);
  chmodSync(database, 0o644);
  assert.throws(() => checkHost(p, disk), /private_permissions/);
  const pub = profile({ ...publication, root }, {});
  checkHost(pub, disk);
  writeFileSync(join(root, '.market-writer.sqlite'), 'corrupt', { mode: 0o600 });
  assert.throws(() => checkHost(pub, disk), /store_unreadable/);
});

import { preview } from '../src/host/preflight.js';
test('invalid private paths and configuration never leak into diagnostics', () => {
  const root = mkdtempSync(join(tmpdir(), 'pc-secret-'));
  try {
    const file = join(root, 'secret.json');
    writeFileSync(file, '{"authorization":"Bearer secret"}', { mode: 0o600 });
    for (const name of [file, file + 'secret', 'secret']) {
      const report = preview(name);
      assert.equal(report.ok, false);
      assert.doesNotMatch(JSON.stringify(report), /secret|Bearer|tmp\//);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
