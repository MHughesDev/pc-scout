import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StorageCoverage, StorageRows, StorageModels } from '../src/components/StorageModels.js';

test('storage lookup opens on demand and states attribution, reconciliation and comparison limits', () => {
  const closed = renderToStaticMarkup(createElement(StorageModels));
  assert.match(closed, /Storage model lookup/);
  assert.doesNotMatch(closed, /Reading storage models/);
  const totals = { raw: 12, conflictRows: 2, duplicates: 1, excluded: 3, evidence: 6, groups: 2 };
  const html = renderToStaticMarkup(createElement(StorageCoverage, { coverage: {
    ...totals, source: 'https://example.org', publisher: 'Test', revision: 'fixture', terms: 'https://example.org/terms',
    license: 'CC BY 4.0', classes: [{ kind: 'SSD', ...totals }], conflictKeys: 1, multiSizeLabels: 1,
    makers: [], sizes: [],
  } }));
  assert.match(html, /6 source reports/);
  assert.match(html, /Source reports can overlap/);
  assert.match(html, /cannot establish unique products/);
  assert.match(html, /Conflict rows/);
  assert.match(html, /example.org\/tree\/fixture/);
  assert.match(html, /CC BY 4.0/);
});

test('storage groups show distinct reported sizes and escape source labels', () => {
  const row = { kind: 'NVMe', maker: 'Example', model: '<script>', size: '1 TB', sizeCount: 2, reports: 20 };
  const html = renderToStaticMarkup(createElement(StorageRows, { items: [row, { ...row, size: '500 GB', reports: 10 }] }));
  assert.match(html, /500 GB/);
  assert.match(html, /1 TB/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
