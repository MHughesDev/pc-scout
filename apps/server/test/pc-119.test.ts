import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundled, readEdition, validate } from '../src/components/snapshot.js';

test('the reviewed pins authenticate attribution, manifests and withheld variants', () => {
  const api = readEdition(bundled, 'techapi'), fuel = readEdition(bundled, 'techfuel');
  assert.deepEqual([api.pin.records, fuel.pin.records], [18426, 126]);
  const monitors = api.rows.filter(row => row.group === 'monitor');
  assert.equal(monitors.length, 209);
  const refused = { ...monitors[0]!, variant: { source_dataset: 'amazon-monitor-durjoychandrapaul', source_row: 1 } };
  assert.throws(() => validate('techapi', [refused]), /variant/);
  assert.throws(() => validate('techfuel', [{ ...fuel.rows[0]!, surprise: 'extra' }]), /metadata/);
});

import { compareEdition, preview } from '../src/components/edition.js';

test('the rebuilt pair has no gain and preserves all fifteen groups', () => {
  const { editions } = preview(bundled);
  assert.deepEqual(editions.map(e => [e.unchangedGroups, e.cells, e.totals]), [18426, 126].map((n, i) => [
    i ? 7 : 8, { unchanged: i ? 698 : 127650, added: 0, revised: 0, removed: 0 },
    { unchanged: n, added: 0, revised: 0, removed: 0 },
  ]));
});

test('removed IDs, changed metadata, zero values, arrays and schema changes remain distinguishable', () => {
  const { rows } = readEdition(bundled, 'techfuel');
  const next = structuredClone(rows);
  const first = next[0]!;
  first.fields.cores = 0;
  first.fields.supported_chipsets = ['changed'];
  first.fields.threads = 'changed type';
  next[1]!.name += ' rev. 2';
  next.pop();
  const diff = compareEdition('techfuel', rows, next);
  assert.equal(diff.compatible, false);
  assert.equal(diff.totals.revised, 2);
  assert.equal(diff.totals.removed, 1);
  assert.equal(diff.cells.revised, 3);
  assert.deepEqual(diff.groups[0]!.drift, ['threads:string']);
  assert.deepEqual(diff.groups.at(-1)!.removed, [rows.at(-1)!.id]);
  assert.deepEqual(compareEdition('techfuel', rows, [...rows].reverse()).unchangedGroups, 7);
});

import { mkdtempSync, existsSync, mkdirSync, rmSync, readFileSync, writeFileSync, cpSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepare, stage } from '../src/components/review.js';

test('a partial build leaves no visible or orphaned release and cannot overwrite its predecessor', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-119-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  assert.throws(() => stage(output, path => { mkdirSync(join(path, 'techapi')); throw Error('interrupted'); }), /interrupted/);
  assert.ok(!existsSync(output));
  assert.deepEqual(readdirSync(dir), []);
  mkdirSync(output);
  assert.throws(() => stage(output, () => assert.fail()), /exists/);
  cpSync(join(bundled,'techfuel'), join(dir,'techfuel'), { recursive: true });
  const manifest = join(dir,'techfuel','manifest.json');
  const json = JSON.parse(readFileSync(manifest, 'utf8'));
  writeFileSync(manifest, JSON.stringify({ ...json, license: 'permission revoked' }));
  assert.throws(() => readEdition(dir, 'techfuel', false), /license/);
  writeFileSync(manifest, JSON.stringify({ ...json, schema: 2 }));
  assert.throws(() => readEdition(dir, 'techfuel', false), /schema/);
});

test('approval binds the exact comparison and leaves the old pair intact', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-119-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'prepared');
  assert.throws(() => prepare(bundled, target, 'stale'), /stale review/);
  prepare(bundled, target, preview(bundled).reviewDigest);
  assert.deepEqual(readFileSync(join(target,'reviewed.json')), readFileSync(join(bundled,'reviewed.json')));
  assert.deepEqual(readEdition(target,'techfuel').pin, readEdition(bundled,'techfuel').pin);
});
