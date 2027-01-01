import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReferenceDetail, ReferenceCoverage } from '../src/components/ComponentSpecifications.js';

test('technical details distinguish a source flag from a missing URL and escape publisher fields', () => {
  const row = { id: 'fixture', name: '<script>1</script>', source: 'techapi', group: 'cpu',
    publisherVerified: false, citations: ['https://example.org/x'], release: '1993',
    fields: { base_clock_ghz: 0.1, has_feature: false, pins: 0 } } as const;
  const html = renderToStaticMarkup(createElement(ReferenceDetail, { row }));
  assert.match(html, /Unverified by publisher/);
  assert.match(html, /example.org/);
  assert.match(html, /base clock ghz/);
  assert.match(html, /<dd>false<\/dd>/);
  assert.match(html, /<dd>0<\/dd>/);
  assert.doesNotMatch(html, /<script>|1993-01|No individual/);
  const missing = renderToStaticMarkup(createElement(ReferenceDetail, { row: { ...row, fields: {}, citations: [] } }));
  assert.match(missing, /No structured specifications/);
  assert.match(missing, /No individual source URL/);
});

test('field population discloses source-group denominators and missing BIOS evidence', () => {
  const entry = { source: 'techfuel', group: 'motherboard', rows: 4, populated: 3, cited: 2, publisherVerified: null,
    cells: 3, fields: [{ key: 'socket', present: 3 }], hardware: [{ key: 'motherboard.biosVersion', label: 'BIOS version', present: 0 }] };
  const html = renderToStaticMarkup(createElement(ReferenceCoverage, { entry }));
  assert.match(html, /75\.0%/);
  assert.match(html, /4 records/);
  assert.match(html, /BIOS version/);
  assert.doesNotMatch(html, /marked verified/);
});
