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
