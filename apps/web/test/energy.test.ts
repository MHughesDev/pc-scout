import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EnergyRecord, Population } from '../src/components/Specifications.js';

const source = {
  id: 'test-view', name: 'Test table', publisher: 'Example', source: 'https://example.org/',
  license: 'fixture', collected: '2026-12-31', updated: '2026-12-30', responseDate: '2026-12-31',
  dataSha256: '', metadataSha256: '', records: 4, cells: 3, us: 1, columns: 2,
};
const fields = [
  { dataset: source.id, key: 'power', label: 'Minimum power (W)', type: 'number', populated: 3 },
  { dataset: source.id, key: 'missing', label: 'Absent', type: 'text', populated: 0 },
];

test('certification details retain provenance, units, source scope and code warnings without active HTML', () => {
  const item = { dataset: source.id, valid: 2, shared: 1, rejected: 4,
    row: { brand_name: '<script>alert(1)</script>', model_number: 'Configuration A', pd_id: '1234567', power: '12.00' } };
  const html = renderToStaticMarkup(createElement(EnergyRecord, { item, source, fields }));
  assert.match(html, /Minimum power \(W\)/);
  assert.match(html, /12\.00/);
  assert.match(html, /Review product codes/);
  assert.match(html, /1 shared with other records · 4 excluded tokens/);
  assert.match(html, /Source updated 2026-12-30 · Collected 2026-12-31/);
  assert.doesNotMatch(html, /<script>|Absent/);
});

test('field coverage includes zero population with a publication-wide denominator', () => {
  const html = renderToStaticMarkup(createElement(Population, { source, fields }));
  assert.match(html, /Across all 4 records/);
  assert.match(html, /75\.0%/);
  assert.match(html, /0\.0%/);
  assert.match(html, /Absent/);
});
