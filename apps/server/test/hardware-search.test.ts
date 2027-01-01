import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateQuery } from '../src/saved/validation.js';
import { DEFAULT_DRAFT, toSearchQuery } from '../../web/src/lib/query.js';
import { copyFilters } from '../../web/src/lib/saved.js';

test('a saved parts search preserves exact false, range and unknown predicates', () => {
  const attributeFilters = { 'memory.ecc': false, 'memory.voltageV': { max: 1.35 }, 'memory.rank': null };
  const draft = { ...DEFAULT_DRAFT, mode: 'part' as const, category: 'memory' as const, attributeFilters };
  const fields = JSON.parse(JSON.stringify(toSearchQuery(draft)));
  const query = validateQuery({ ...fields, includeProviders: ['ebay-us'] });
  assert.deepEqual(copyFilters(query)?.attributeFilters, attributeFilters);
  const pc = toSearchQuery({ ...draft, mode: 'pc' });
  assert.ok(!('attributeFilters' in pc));
  for (const bad of [{ 'cpu.socket': 'AM5' }, { 'product.mpn': 'token=secret' }, { 'memory.modules': -1 }]) {
    assert.throws(() => validateQuery({ ...query, attributeFilters: bad }), TypeError);
  }
});
