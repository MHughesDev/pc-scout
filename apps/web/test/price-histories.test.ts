import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DatedAsk } from '../src/components/PriceHistories.js';

test('model history distinguishes group from captured title and flags a possible catalog overlap', () => {
  const row = {category:'ram',group:'kit',label:'32GB kit',title:'Test <script> 2x16GB',date:'2027-01-01',
    cents:12345,method:'ram-usd-per-gb-newegg-affiliate-feed-v2',overlap:true};
  const view = renderToStaticMarkup(createElement(DatedAsk, {row, show:() => {}}));
  assert.match(view,/Memory kits/);
  assert.match(view,/32GB kit/);
  assert.match(view,/2x16GB/);
  assert.match(view,/affiliate-feed-v2/);
  assert.match(view,/\$123\.45/);
  assert.match(view,/May overlap/);
  assert.match(view,/View group history/);
  assert.doesNotMatch(view,/<script>|In stock|Sold/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(DatedAsk,{row:{...row,overlap:false}})),/May overlap|View group/);
});
