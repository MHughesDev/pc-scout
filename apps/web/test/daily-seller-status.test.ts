import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SellerStatus } from '../src/components/DailyUpdates.js';

test('daily seller evidence separates gaps from zero yield and cache from last verification', () => {
  const blank = {
    ready: false, day: '2027-01-02', eligible: 250, collected: null, resolved: null, distinct: null, withheld: null,
    enabled: true, state: 'waiting', next: null, retryAfter: null, lastVerified: null, verifiedDay: null,
  };
  const report = (data: Parameters<typeof SellerStatus>[0]['data']) =>
    renderToStaticMarkup(createElement(SellerStatus, { data }));
  const missing = report(blank);
  assert.match(missing, /Waiting for today’s storage archive/);
  assert.match(missing, /No seller ID release/);
  assert.doesNotMatch(missing, /0 of 250/);
  const filled = report({ ...blank, ready: true, state: 'cached', resolved: 0, distinct: 0, withheld: 250,
    collected: Date.parse('2027-01-02T13:10:00Z'), lastVerified: Date.parse('2027-01-01T13:10:00Z'), verifiedDay: '2027-01-01' });
  assert.match(filled, /0 of 250 accepted prices identified/);
  assert.match(filled, /250 withheld/);
  assert.match(filled, /Last result cached/);
  assert.match(filled, /Last verified download .* for 2027-01-01/);
  assert.match(filled, /cannot recover missed identifiers/);
});
