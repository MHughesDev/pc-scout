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
