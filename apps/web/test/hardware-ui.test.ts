import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { hardwareFacets, PART_CATEGORIES, compatibilityTargets, normalizeListing } from '@pc-scout/core';
import { HardwareFilters } from '../src/components/HardwareFilters.js';
import { FitPanel, HardwareEvidence } from '../src/components/HardwareEvidence.js';

test('every category renders the schema fields and selected host inputs', () => {
  for (const category of PART_CATEGORIES) {
    const fields = hardwareFacets(category);
    const filters = Object.fromEntries(fields.map(f => [f.key, null]));
    const html = renderToStaticMarkup(createElement(HardwareFilters, { category, filters, onChange: () => {} }));
    assert.equal(html.match(/Only unresolved values/g)?.length, fields.length, category);
    const form = renderToStaticMarkup(createElement(FitPanel, { categories: [category], update: () => {} }));
    for (const { field } of compatibilityTargets(category)) assert.ok(form.includes('name="' + field + '"'), field);
  }
});

test('false, exact numeric values and unknowns have separate display states', () => {
  const html = renderToStaticMarkup(createElement(HardwareFilters, { category: 'memory',
    filters: { 'memory.ecc': false, 'memory.voltageV': 1.25, 'memory.rank': null }, onChange: () => {} }));
  assert.match(html, /<option value="false" selected="">No<\/option>/);
  assert.equal(html.match(/value="1\.25"/g)?.length, 2);
  assert.equal(html.match(/Only unresolved values/g)?.length, 1);
  const listing = normalizeListing({ externalId: '1', price: 5, category: 'memory', title: 'Test kit',
    url: 'https://shop.example/1' }, { kind: 'part', provider: { id: 'test', name: 'Test', tier: 'T1' } })!;
  const card = renderToStaticMarkup(createElement(HardwareEvidence, { listing,
    installation: { category: 'memory', fields: [] } }));
  assert.match(card, /Fit unknown/);
  assert.doesNotMatch(card, /Fit compatible/);
});
