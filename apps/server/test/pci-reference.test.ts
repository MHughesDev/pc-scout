import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { parsePciIds, PCI_IDS_PROJECT } from '@pc-scout/core';
import { pciBook } from '../src/components/pci-routes.js';
import { registerComponents } from '../src/components/routes.js';

test('PCI references offer offline exact lookup, name search, stable pages and attributable public lines', async t => {
  const app = Fastify();
  registerComponents(app);
  t.after(() => app.close());
  t.mock.method(globalThis, 'fetch', async () => assert.fail('No request allowed'));
  const path = '/api/specifications/pci?';
  const read = async (query: string) => (await app.inject(path + query)).json();
  const result = await read('id=10DE%3A2684');
  assert.equal(result.namespace, 'PCI');
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.coverage, { keys: 43056, matched: 43006, unknown: 50, ambiguous: 0, malformed: 0,
    kinds: { vendor: 2529, device: 22193, subsystem: 18284, generic_subsystem: 0 } });
  assert.equal(result.release.license, 'BSD-3-Clause');
  assert.match(result.release.source, /github\.com\/pciutils\/pciids\/blob\/[a-f0-9]{40}\/pci.ids$/);
  assert.equal(result.items[0].line, 13728);
  assert.equal(result.items[0].vendor.name, 'NVIDIA Corporation');
  assert.equal((await read('q=NVIDIA+RTX+4090&kind=device')).items.some((row: { id: string }) => row.id === '10de:2684'), true);
  const child = (await read('id=10de:0020:1043:0200')).items[0];
  assert.equal(child.name, 'V3400 TNT');
  assert.equal(child.controller.id, '10de:0020');
  assert.equal(child.subsystemVendor.id, '1043');
  assert.equal((await read('id=ffff')).items[0].review, true);
  for (const id of ['109e:036e:0000:0001', '10de:2684:0000:aaaa']) {
    const miss = await read('id=' + id);
    assert.equal(miss.status, 'unknown');
    assert.deepEqual(miss.items, []);
  }
  assert.equal((await read('id=10de:2684:0000')).status, 'malformed');
  for (const query of ['offset=-1', 'kind=fake', 'id=10de&q=NVIDIA', 'id=10de&offset=1', 'q=' + 'a'.repeat(97)]) {
    assert.equal((await app.inject(path + query)).statusCode, 400);
  }
  const page = await read('kind=device');
  assert.equal(page.total, 22193);
  const next = await read('kind=device&offset=20');
  assert.equal(new Set([...page.items, ...next.items].map(row => row.id)).size, 40);
  assert.deepEqual(await read('kind=device'), page);
});

test('an ambiguous parent keeps the device out of search without affecting an unrelated vendor', () => {
  const index = parsePciIds('# Version: 2027.01.01\n1010 First\n\t0123 Child\n1010 Second\n2020 Separate', {
    ...PCI_IDS_PROJECT, retrievedAt: '2027-01-01T10:00:00Z',
  });
  const book = pciBook(index);
  assert.equal(book({}).coverage.ambiguous, 2);
  assert.equal(book({ id: '1010:0123' }).status, 'ambiguous');
  assert.equal(book({ q: 'Child' }).total, 0);
  assert.equal(book({ q: 'separate' }).total, 1);
});
