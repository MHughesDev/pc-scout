import test from 'node:test';
import assert from 'node:assert/strict';
import { assertScope, type Scope } from '../src/components/claims/scope.js';

const scope: Scope = {
  maker: 'Example', category: 'memory', source: 'https://maker.example/sheet',
  edition: '2026-Q4', attribution: 'Generated sample', license: 'synthetic-local',
  approvedMs: 10, observedMs: 5, expiresMs: 100, uses: ['local-review'],
  fields: ['memory.totalGB','memory.voltageV','memory.ecc'],
  parts: ['A','B'].map(revision => ({ mpn: 'KIT-001', revision, section: 'Table 1' })),
};
test('PC-83 binds approved uses and sheet to explicit revision keys', () => {
  assertScope(scope, 50);
  for (const change of [{ expiresMs: 50 }, { uses: ['compatibility'] }, { fields: ['product.mpn'] },
    { fields: ['gpu.lengthMm'] }, { parts: [] }, { source: 'https://example.org/?secret' },
    { verifiedMs: 51 }, { parts: [{ ...scope.parts[0], mpn: 'KIT-0*' }] },
    { parts: [{ ...scope.parts[0], revision: '1.x' }] }]) {
    assert.throws(() => assertScope({ ...scope,...change } as Scope, 50));
  }
});
