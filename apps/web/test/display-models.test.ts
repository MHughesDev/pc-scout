import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DisplayRecord } from '../src/components/DisplayModels.js';

test('display records mark disputed measurements and leave withheld cells blank', () => {
  const sample = { input: 'analog' as const, maker: 'Maker <A>', resolution: '1024x768', inches: null,
    samples: 3, dated: 0, earliest: null, latest: null };
  const html = renderToStaticMarkup(createElement(DisplayRecord, { model: {
    code: 'TST1234', disputed: true, makerConflict: true, samples: 6, variants: [
      sample, { ...sample, maker: 'Maker B', input: 'digital', resolution: '1920x1080', inches: 24 },
    ],
  } }));
  assert.match(html, /Conflicting resolution or diagonal/);
  assert.match(html, /Different maker labels/);
  assert.match(html, /Maker &lt;A&gt;/);
  assert.match(html, /24.0/);
  assert.match(html, /<td>—<\/td>/);
  assert.doesNotMatch(html, /null|undefined/);
});
