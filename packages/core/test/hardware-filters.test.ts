import test from 'node:test';
import assert from 'node:assert/strict';
import { PART_CATEGORIES, facetsForQuery, hardwareFacets, hardwareFields, normalizeListing, passesQuery,
  validAttributeFilters, assessListingCompatibility, compatibilityTargets } from '../src/index.js';
import type { PartCategory, PartQuery, RawListing } from '../src/index.js';

function part(category: PartCategory, title: string, structured?: RawListing['structured']) {
  return normalizeListing({ title, structured, category, price: 20, externalId: 'part',
    url: 'https://store.example/item' }, { kind: 'part', provider: { id: 'test', tier: 'T1', name: 'Test' } })!;
}

test('each category exposes typed, serializable and executable filters with explicit unknowns', () => {
  assert.equal(PART_CATEGORIES.length, 31);
  let total = 0;
  for (const category of PART_CATEGORIES) {
    const fields = hardwareFacets(category);
    const keys = fields.map(f => f.key);
    const specific = fields.filter(f => !f.key.startsWith('product.'));
    total += specific.length;
    assert.ok(specific.length >= 2, category);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(fields, facetsForQuery('part', category).filter(f => f.group === 'hardware'));
    assert.ok(compatibilityTargets(category).length);
    const unknown = part(category, 'Unspecified');
    for (const f of fields) {
      assert.equal(f.attributeKind, hardwareFields(category)[f.key]?.kind);
      const candidate = f.attributeKind === 'number' ? Math.max(1, f.min ?? 0)
        : f.attributeKind === 'boolean' ? false : f.options?.[0]?.value ?? 'Sample';
      const query: PartQuery = { mode: 'part', category, attributeFilters: { [f.key]: candidate } };
      assert.ok(validAttributeFilters(category, query.attributeFilters), f.key);
      assert.equal(passesQuery(unknown, query), false, f.key);
      assert.ok(passesQuery(unknown, { ...query, attributeFilters: { [f.key]: null } }), f.key);
      const listing = { ...unknown, specs: { kind: 'part' as const, category, attributes: { [f.key]: candidate } },
        provenance: { ...unknown.provenance, [f.key]: { source: 'structured' as const, confidence: 1 } } };
      assert.ok(passesQuery(listing, JSON.parse(JSON.stringify(query))), f.key);
      assert.ok(!passesQuery(listing, { ...query, attributeFilters: { [f.key]: null } }), f.key);
    }
  }
  assert.ok(total >= 340, 'hardware fields excluding common identity fields: ' + total);
  assert.doesNotThrow(() => facetsForQuery('part', '__proto__'));
});

test('explicit false, true, missing, strict evidence and bounded quantities stay distinct', () => {
  const row = part('memory', 'DDR5 2×16GB 1Rx8 1.35V EXPO Non-ECC');
  const q: PartQuery = { mode: 'part', category: 'memory', attributeFilters: {
    'memory.ecc': false, 'memory.expo': true, 'memory.voltageV': { min: 1.1, max: 1.35 },
    'memory.modules': 2, 'memory.rank': '1R', 'memory.moduleGB': 16,
  } };
  assert.ok(passesQuery(row, q));
  assert.ok(!passesQuery(row, { ...q, specMode: 'strict' }));
  assert.ok(!passesQuery(row, { ...q, attributeFilters: { 'memory.voltageV': { max: 1.34 } } }));
  assert.ok(!passesQuery(part('memory', 'DDR5 on-die ECC'), { ...q, attributeFilters: { 'memory.ecc': false } }));
  const explicit = part('memory', 'DDR5', { ECC: false, voltage: '1.35 V' });
  assert.ok(passesQuery(explicit, { ...q, specMode: 'strict', attributeFilters: { 'memory.ecc': false, 'memory.voltageV': 1.35 } }));
  const conflict = part('memory', 'DDR5', { ECC: false, 'memory.ecc': true });
  assert.ok(passesQuery(conflict, { ...q, attributeFilters: { 'memory.ecc': null } }));
  assert.ok(!passesQuery(conflict, { ...q, attributeFilters: { 'memory.ecc': true } }));
});

test('reject unknown paths, mismatched categories, units, malformed predicates and empty bounds', () => {
  for (const input of [[], null, {}, { 'cpu.socket': 'AM5' }, { 'memory.voltageV': '1.2 V' },
    { 'memory.ecc': 'false' }, { 'memory.rank': 'INVALID' }, { 'memory.modules': { min: 4, max: 2 } },
    { 'memory.modules': 2.5 }, { 'memory.modules': {} }, { 'memory.modules': { op: 2 } },
    { 'memory.modules': Infinity }, { constructor: 'x' }, JSON.parse('{"__proto__":true}')]) {
    assert.equal(validAttributeFilters('memory', input), false);
  }
  assert.ok(!validAttributeFilters(undefined, { 'memory.ecc': false }));
});

test('only an explicit structured fan plus matching installation has a positive result', () => {
  const host = Object.entries({
    'case.fanSizeMm': 120, 'case.maxFanThicknessMm': 25,
    'available.fanConnector': '4-pin', 'available.fanHeaders': 1,
  }).map(([field, value]) => ({ field, value, source: 'user', license: 'user-supplied', verifiedMs: 1, confidence: 1 }));
  const row = part('case_fan', 'Case fan', { 'fan.sizeMm': 120, 'fan.thicknessMm': 25, 'fan.connector': '4-pin' });
  assert.equal(assessListingCompatibility(row, host).status, 'compatible');
  assert.equal(assessListingCompatibility(row, host.slice(0, 3)).status, 'unknown');
  assert.equal(assessListingCompatibility(row, host.map(f =>
    f.field === 'case.fanSizeMm' ? { ...f, value: 140 } : f)).status, 'incompatible');
  assert.equal(assessListingCompatibility(part('case_fan', '120mm fan 25mm thick 4-pin'), host).status, 'unknown');
});
