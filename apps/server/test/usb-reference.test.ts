import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { registerComponents } from '../src/components/routes.js';

test('USB lookup preserves its edition, rejects cross-namespace joins and never fetches a missing row', async t => {
  const app = Fastify();
  registerComponents(app);
  t.after(() => app.close());
  t.mock.method(globalThis, 'fetch', async () => assert.fail('No network permitted'));
  const base = '/api/specifications/usb?';
  const read = async (query: string) => (await app.inject(base + query)).json();
  const device = await read('id=046D%3AC52B');
  assert.equal(device.namespace, 'USB');
  assert.deepEqual(device.coverage, { keys: 24017, matched: 24017, unknown: 0, ambiguous: 0, malformed: 0,
    kinds: { vendor: 3430, device: 20587 } });
  assert.equal(device.release.source, 'https://usb-ids.gowdy.us/usb.ids');
  assert.equal(device.release.version, '2026.12.25');
  assert.equal(device.release.license, 'BSD-3-Clause');
  assert.equal(device.items[0].name, 'Unifying Receiver');
  assert.equal(device.items[0].vendor.name, 'Logitech, Inc.');
  assert.deepEqual(await read('id=046d:c52b'), device);
  assert.equal((await read('id=0001:7778')).items[0].review, true);
  assert.equal((await read('id=10de')).items[0].name, 'Authenex, Inc.');
  assert.equal((await app.inject('/api/specifications/pci?id=10de')).json().items[0].name, 'NVIDIA Corporation');
  const miss = await read('id=10de:2684');
  assert.equal(miss.status, 'unknown');
  assert.deepEqual(miss.items, []);
  assert.equal((await read('id=10de:0020:1043:0200')).status, 'malformed');
  const named = await read('q=Logitech+Unifying&kind=device');
  assert.ok(named.items.some((row: { id: string }) => row.id === '046d:c52b'));
  const first = await read('kind=vendor');
  const next = await read('kind=vendor&offset=20');
  assert.equal(first.total, 3430);
  assert.equal(new Set([...first.items, ...next.items].map(row => row.id)).size, 40);
  for (const query of ['offset=-1', 'kind=subsystem', 'id=046d&q=test', 'id=0001&offset=20', 'q=' + 'x'.repeat(97)]) {
    assert.equal((await app.inject(base + query)).statusCode, 400);
  }
});
