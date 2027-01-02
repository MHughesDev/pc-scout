import { test } from 'node:test';
import assert from 'node:assert/strict';
import { facetsForQuery, hardwareFields, normalizeListing, passesQuery } from '@pc-scout/core';
import { validateQuery } from '../src/saved/validation.js';

test('the three expansion classes retain lane evidence and the same saved and public predicates', () => {
  for (const category of ['gpu', 'networking', 'controller_card'] as const) {
    const field = (category === 'networking' ? 'network' : category) + '.pcieLanes';
    const listing = normalizeListing({ title: 'Expansion board', category, price: 20,
      externalId: 'card', url: 'https://shop.example/card', structured: { [field]: 8 } },
      { kind: 'part', provider: { name: 'Example', id: 'mock', tier: 'T1' } })!;
    const facet = facetsForQuery('part', category).find(f => f.key === field)!;
    assert.equal(facet.unit, hardwareFields(category)[field]!.unit);
    assert.equal(listing.provenance?.[field]?.source, 'structured');
    const query = (v: number | null) => validateQuery({ mode: 'part', category, includeProviders: ['ebay-us'],
      attributeFilters: { [field]: v } });
    assert.ok(passesQuery(listing, query(8)));
    assert.ok(!passesQuery(listing, query(4)));
    assert.ok(!passesQuery(listing, query(null)));
  }
});
