import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeListing } from '@pc-scout/core';
import { SystemConfiguration } from '../src/components/SystemConfiguration.js';

test('a system card labels options, unknown and absent roles independently', () => {
  const listing = normalizeListing({ title: 'Mini PC', price: 100, externalId: 'pc',
    url: 'https://shop.example/pc', structured: { 'configured.cpu': 'CPU-1', 'absent.memory': true,
    'optional.storage': 'SSD-2' } },
    { kind: 'pc', provider: { id: 'shop', name: 'Shop', tier: 'T4', region: 'US' } })!;
  const html = renderToStaticMarkup(createElement(SystemConfiguration, { listing }));
  for (const word of ['CPU-1','absent','unknown','Optional SSD-2']) assert.ok(html.includes(word), word);
  assert.doesNotMatch(html, /100|USD/);
});
