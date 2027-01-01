import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, digest, loadReferences, validate } from '../src/components/snapshot.js';

const rows = loadReferences();
const cpu = rows.find(r => r.id === 'core-i9-14900k')!;
const second = rows.find(r => r.id === 'cpu-intel-core-i9-14900k')!;

test('partitioned hardware references keep source-scoped identities, variants and record-level evidence', () => {
  const api = rows.filter(r => r.source === 'techapi');
  const fuel = rows.filter(r => r.source === 'techfuel');
  assert.deepEqual([api.length, fuel.length], [18426, 126]);
  assert.equal(rows.filter(r => r.publisherVerified).length, 10856);
  assert.equal(rows.filter(r => r.citations.length).length, 18523);
  assert.equal(rows.filter(r => Object.keys(r.fields).length).length, 16254);
  assert.equal(new Set(api.filter(r => r.group === 'laptop').map(r => r.base)).size, 5775);
  assert.equal(rows.filter(r => r.variant).length, 1922);
  assert.ok(fuel.every(r => r.publisherCheckDate && r.publisherVerified === undefined));
  assert.ok(api.some(r => r.release?.length === 4));
  assert.ok(api.some(r => r.release?.length === 7));
  assert.ok(!rows.some(r => r.variant?.source_dataset.includes('amazon-monitor')));
});

test('contradictory publisher power labels, zero counts and incomplete CPU evidence remain separate', () => {
  assert.deepEqual([cpu.fields.tdp_w, cpu.fields.max_tdp_w, second.fields.tdp_w], [125, 253, 253]);
  assert.ok(cpu.citations.some(u => u.includes('intel.com')));
  assert.equal(second.citations.length, 1);
  assert.equal(rows.find(r => r.id === 'intel-pentium-m-1-40ghz')!.fields.socket, undefined);
  assert.ok(rows.some(r => r.fields.sata_ports === 0));
  assert.ok(rows.some(r => r.fields.cpu_overclocking === false));
  assert.ok(!rows.some(r => Object.values(r.fields).includes('Unknown')));
});

test('bad partition, citation, duplicate ID, dates, dangling links and prices reject the release', () => {
  const data = Buffer.from('{}\n');
  assert.throws(() => decode(data, { sha256: digest(Buffer.from(' ')), records: 1 }), /checksum/);
  assert.throws(() => decode(data, { sha256: digest(data), records: 2 }), /length/);
  const row = { ...cpu, fields: { cores: 1 } };
  assert.doesNotThrow(() => validate('techapi', [row]));
  assert.throws(() => validate('techapi', [row, row]), /identity/);
  assert.throws(() => validate('techapi', [cpu]), /dangling/);
  for (const patch of [{ release: '2001-02-29' }, { id: '_' }, { name: 'abc\x00d' }, { citations: [] },
    { citations: ['javascript:alert(1)'] }, { citations: ['https://user@example.org/'] },
    { fields: { msrp_usd: 3 } }, { fields: { tdp_w: Infinity } }, { publisherVerified: 'yes' }]) {
    assert.throws(() => validate('techapi', [{ ...row, ...patch }]));
  }
});

import { componentBook, registerComponents } from '../src/components/routes.js';
import { localServer } from '../src/access.js';

test('source-wide reference matrix scopes the denominator before search and exposes unmapped fields', () => {
  const book = componentBook(rows);
  const page = book({ group: 'motherboard', source: 'techfuel', q: 'B650' });
  assert.ok(page.total > 0 && page.total < 16);
  assert.equal(page.categories.length, 31);
  assert.equal(page.categories.filter(c => c.techapi || c.techfuel).length, 8);
  assert.equal(page.categories.find(c => c.category === 'memory')!.techfuel, 13);
  assert.equal(page.categories.find(c => c.category === 'motherboard')!.techapi, 0);
  assert.equal(page.categories.find(c => c.category === 'laptop_parts')!.techapi, 0);
  const board = page.coverage.find(c => c.group === 'motherboard')!;
  assert.equal(board.rows, 16);
  assert.equal(board.cited, 11);
  assert.equal(board.publisherVerified, null);
  assert.equal(board.hardware.find(f => f.key === 'motherboard.socket')!.present, 16);
  assert.equal(board.hardware.find(f => f.key === 'motherboard.biosVersion')!.present, 0);
  assert.equal(page.coverage.reduce((n,c) => n + c.cells, 0), 128348);
  assert.equal(page.coverage.flatMap(c => c.fields).length, 141);
  assert.equal(page.coverage.flatMap(c => c.hardware).reduce((n,c) => n + c.present, 0), 41967);
  assert.equal(book({ evidence: 'verified' }).total, 10856);
  assert.equal(book({ evidence: 'empty' }).total, 2298);
  assert.equal(book({ evidence: 'verified', source: 'techfuel' }).total, 0);
  assert.equal(book({ evidence: 'cited', source: 'techfuel' }).total, 97);
  for (const t of [cpu, second]) assert.ok(book({ q: 'Core i9 14900K' }).items.includes(t));
});

test('local API distinguishes each release, rejects invalid controls and pages across variants', async t => {
  const app = localServer();
  t.after(() => app.close());
  registerComponents(app);
  const get = (query: string) => app.inject('/api/component-specifications?' + query);
  const response = await get('group=laptop');
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  const page = response.json();
  assert.equal(page.total, 6514);
  assert.equal(page.releases.techapi.license, 'CC BY-SA 4.0');
  assert.equal(page.releases.techfuel.license, 'CC BY 4.0');
  const next = (await get('group=laptop&offset=15')).json();
  assert.equal(new Set([...page.items, ...next.items].map(r => r.id)).size, 30);
  assert.equal((await get('offset=18551')).json().items.length, 1);
  for (const query of ['q=' + 'a'.repeat(101), 'source=bad', 'evidence=__proto__', 'group=../', 'offset=-1']) {
    assert.equal((await get(query)).statusCode, 400);
  }
});
