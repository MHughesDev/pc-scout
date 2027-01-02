import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { serviceParts, lookupService, type ServicePart } from '../src/components/qualified/service.js';
import { importTable, type Permission } from '../src/components/qualified/table.js';

const battery: ServicePart = { mpn: 'FRU-1', section: 'M100', revision: 'A', kind: 'battery', supported: true };
function install(t: TestContext, rows: ServicePart[]) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-128-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'table.json');
  const category = rows[0]!.kind === 'rack' ? 'server_parts' : 'laptop_parts';
  const scope: Permission = { source: 'https://maker.example/parts', edition: 'fixture', category,
    maker: 'Maker', license: 'fixture', attribution: 'maker', approvedMs: 1, observedMs: 2, verifiedMs: 3, expiresMs: 10,
    uses: ['local-review','compatibility'], fields: [category + '.type'],
    columns: [...new Set(rows.flatMap(Object.keys))], parts: rows.map(({ mpn,section,revision }) => ({ mpn,section,revision })) };
  writeFileSync(file,JSON.stringify(rows));
  const preview = importTable(serviceParts, dir, scope, file, 4);
  importTable(serviceParts,dir,scope,file,4,preview);
  return dir;
}

test('isolate service tables by model and revision, reject serial columns and withhold cycles', t => {
  const dir = install(t, [
    { ...battery, replacedBy: 'FRU-2' }, { ...battery, mpn: 'FRU-2', replacedBy: 'FRU-1' },
    { ...battery, section: 'M101', supported: false }, { ...battery, revision: 'B', replacedBy: 'FRU-7' },
  ]);
  assert.equal(lookupService(dir,'M100','A','FRU-1',5).state, 'cycle');
  assert.equal(lookupService(dir,'M101','A','FRU-1',5).row?.supported, false);
  assert.equal(lookupService(dir,'M100','B','FRU-1',5).state, 'unresolved-replacement');
  assert.equal(lookupService(dir,'M100','C','FRU-1',5).state, 'unlisted');
  assert.throws(() => install(t,[{ ...battery, serial: 'dummy' } as ServicePart]), /incomplete-table/);
});

import { assessService } from '../src/components/qualified/service.js';
test('evaluate only a documented endpoint with the matching enclosure and host requirements', t => {
  const dir = install(t, [
    { ...battery, replacedBy: 'FRU-2' }, { ...battery, mpn: 'FRU-2', voltageV: 11.4, connector: 'A' },
    { ...battery, mpn: 'FRU-3', kind: 'panel', connector: 'eDP', pinout: 'P1' },
  ]);
  const host = { kind: 'battery' as const, connector: 'A', voltageV: 11.4 };
  assert.equal(assessService(dir,'M100','A','FRU-1',host,4).status,'compatible');
  assert.equal(assessService(dir,'M100','A','FRU-1',{ ...host, voltageV: 14 },4).status,'incompatible');
  assert.equal(assessService(dir,'M100','A','FRU-1',{ ...host, connector: undefined },4).status,'unknown');
  const panel = { kind: 'panel' as const, connector: 'eDP', pinout: 'P2' };
  assert.equal(assessService(dir,'M100','A','FRU-3',panel,4).status,'incompatible');
  assert.equal(assessService(dir,'M100','A','FRU-3',{ ...panel, pinout: 'P1' },4).status,'compatible');
  assert.equal(assessService(dir,'M100','A','FRU-3',{ ...panel, pinout: undefined },4).status,'unknown');
  const rack = { kind: 'rack' as const, rail: 'R1', backplane: 'B1', availableMm: 600 };
  const server = install(t,[{ ...battery, kind: 'rack', rail: 'R1', backplane: 'B1', depthMm: 600 }]);
  assert.equal(assessService(server,'M100','A','FRU-1',rack,4).status,'compatible');
  assert.equal(assessService(server,'M100','A','FRU-1',{ ...rack, availableMm: 599 },4).status,'incompatible');
  assert.equal(assessService(server,'M100','A','FRU-1',{ ...rack, rail: undefined },4).status,'unknown');
});
