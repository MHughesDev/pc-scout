import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facetsForQuery, hardwareFields, normalizeListing, passesQuery } from '@pc-scout/core';
import { validateQuery } from '../src/saved/validation.js';

test('PC-124 preserves structured units and saved predicates', () => {
  const examples = [["psu","psu.watts",700],["case","case.maxGpuMm",350],["cpu_cooler","cooler.heightMm",160],["case_fan","fan.sizeMm",120],["thermal","thermal.thicknessMm",1.5]] as const;
  for (const [category,field,value] of examples) {
    const listing = normalizeListing({ title: 'Expansion board', category, price: 20,
      externalId: 'card', url: 'https://shop.example/card', structured: { [field]: value } },
      { kind: 'part', provider: { name: 'Example', id: 'mock', tier: 'T1' } })!;
    const facet = facetsForQuery('part', category).find(f => f.key === field)!;
    assert.equal(facet.unit, hardwareFields(category)[field]!.unit);
    assert.equal(listing.provenance?.[field]?.source, 'structured');
    const query = (v: number | boolean | string | null) => validateQuery({ mode: 'part', category, includeProviders: ['ebay-us'],
      attributeFilters: { [field]: v } });
    assert.ok(passesQuery(listing, query(value)));

    assert.ok(!passesQuery(listing, query(null)));
  }
});
