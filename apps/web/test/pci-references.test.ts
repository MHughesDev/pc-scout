import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PciDetail } from '../src/components/PciReferences.js';

test('PCI references separate vendors, escape published labels and link to the exact cited line', () => {
  const html = renderToStaticMarkup(createElement(PciDetail, { source: 'https://example.org/pci.ids',
    row: { kind: 'subsystem', id: '1234:5678:abcd:0001', line: 8, name: 'Unknown <test>', review: true,
      vendor: { kind: 'vendor', name: 'Example', id: '1234', line: 6 },
      controller: { kind: 'device', name: 'Example chip', id: '1234:5678', line: 7 },
      subsystemVendor: { kind: 'vendor', name: 'Supplier', id: 'abcd', line: 10 },
    },
  }));
  assert.match(html, /Unknown &lt;test&gt;/);
  assert.match(html, /Review the published name/);
  assert.match(html, /Subsystem vendor/);
  assert.match(html, /abcd · Supplier/);
  assert.match(html, /1234:5678 · Example chip/);
  assert.match(html, /pci\.ids#L8/);
});
