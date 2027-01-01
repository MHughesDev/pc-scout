import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UsbDetail } from '../src/components/PciReferences.js';

test('USB product labels are escaped, namespaced and traceable to the published line', () => {
  const text = renderToStaticMarkup(createElement(UsbDetail, { row: { kind: 'device', id: 'abcd:0123',
    name: '<fixture>', review: true, line: 26, vendor: { kind: 'vendor', id: 'abcd', name: 'Example', line: 25 } } }));
  assert.match(text, /USB abcd:0123/);
  assert.match(text, /usb.ids · line 26/);
  assert.match(text, /abcd · Example/);
  assert.match(text, /&lt;fixture&gt;/);
  assert.match(text, /Review the published name/);
  assert.doesNotMatch(text, /PCI/);
});
