import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HddTable } from '../src/components/HddIndex.js';

const point = { date: '2026-08-17', tb: 6, price: 15800, low: 2633, curve: 2600, median: null,
  n: null, listings: 149, title: '<script>1</script>', brand: 'Example', updated: '2026-08-17T01:14:52.533429+00:00',
  flags: ['Daily and curve lows differ'], lowHold: 'First snapshot', medianHold: 'First snapshot',
  lowChange: null, medianChange: null };

test('conflicts remain visible with both values and an independent timestamp, without a made-up median', () => {
  const html = renderToStaticMarkup(createElement(HddTable, { items: [point], release: 'https://example.org', history: false }));
  assert.match(html, /Daily and curve lows differ/);
  assert.match(html, /\$26\.33\/TB/);
  assert.match(html, /\$26\.00\/TB/);
  assert.match(html, /Unreported/);
  assert.match(html, /Withheld · First snapshot/);
  assert.match(html, /01:14:52\.533429/);
  assert.match(html, /price-index-2026-08-17\.json/);
  assert.doesNotMatch(html, /<script>|\$0\.00/);
});

test('history distinguishes a zero delta and decrease from a withheld comparison', () => {
  const row = { ...point, curve: null, median: 2700, n: 11, flags: [], lowHold: null, medianHold: null,
    lowChange: 0, medianChange: -10 };
  const html = renderToStaticMarkup(createElement(HddTable, { items: [row], release: 'https://example.org', history: true }));
  assert.match(html, /No change/);
  assert.match(html, /-\$0\.10/);
  assert.match(html, /<time dateTime="2026-08-17"/i);
  assert.doesNotMatch(html, /Withheld/);
});
