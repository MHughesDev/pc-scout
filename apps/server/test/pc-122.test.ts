import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { boards } from '../src/components/qualified/boards.js';
import { stageTable, importTable, readTable, type Permission } from '../src/components/qualified/table.js';

const part = { mpn: 'B100', revision: '1.0', section: 'QVL' };
const row = { ...part, cpuMpn: 'C10', package: 'boxed' as const, stepping: 'A1', socket: 'AM5', chipset: 'X870',
  bios: 'F3', supported: true };
const scope: Permission = { source: 'https://board.example/support', maker: 'Vendor', edition: '2026.01',
  attribution: 'Board vendor', license: 'fixture', category: 'motherboard', approvedMs: 1, observedMs: 1,
  verifiedMs: 2, expiresMs: 10, uses: ['local-review','compatibility'], parts: [part],
  fields: ['motherboard.socket','motherboard.chipset'], columns: Object.keys(row) };
test('stage exact support rows with conflicts held, grants enforced and durable replay', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-122-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'support.json');
  writeFileSync(path, JSON.stringify([row, row]));
  const preview = importTable(boards, dir, scope, path, 3);
  assert.equal(preview.totals.duplicate, 1);
  importTable(boards, dir, scope, path, 3, preview);
  assert.equal(readTable(boards,dir,3)?.pin, preview.candidate);
  assert.equal(importTable(boards,dir,scope,path,3).totals.unchanged, 1);
  assert.throws(() => readTable(boards,dir,10), /expired/);
  const invalid = stageTable(boards,scope,JSON.stringify([row,{ ...row, supported: false },{ ...row, revision: '*' }]),3);
  assert.equal(invalid.totals.deferred, 2);
  assert.equal(invalid.totals.rejected, 1);
});

const dimm = { ...row, dimmMpn: 'D100', population: 2, mode: 'JEDEC-5600', laterBios: ['F8','F10'] };
const qualified = { ...scope, columns: Object.keys(dimm) };
test('preserve package, CPU, memory populations and documented BIOS lists as scoped rows', () => {
  const input = [dimm, { ...dimm, population: 4, supported: false }, { ...dimm, package: 'tray' },
    { ...dimm, cpuMpn: 'C11' }, { ...dimm, mode: '' }, { ...dimm, laterBios: ['F*'] }, { ...dimm, population: 0 }];
  const result = stageTable(boards, qualified, JSON.stringify(input), 3);
  assert.equal(result.totals.accepted, 4);
  assert.equal(result.totals.rejected, 3);
  assert.equal(result.table.rows.filter(r => r.supported === false).length, 1);
});
