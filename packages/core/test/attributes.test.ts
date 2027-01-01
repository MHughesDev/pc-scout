import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPartSpecs, HARDWARE_PARSER_VERSION, normalizeListing } from '../src/index.js';

test('scoped classification wins over a generic mention of the host or interface', () => {
  for (const [title, expected] of [
    ['USB-C dock HDMI monitor', 'docking_station'], ['NVMe external SSD', 'external_storage'],
    ['AM5 CPU cooler', 'cpu_cooler'], ['Laptop motherboard DDR5', 'laptop_parts'],
    ['SATA RAID controller', 'controller_card'], ['X870E motherboard Ryzen 9 DDR5', 'motherboard'],
    ['HDMI cable for RTX 4080', 'cables_adapters'], ['RTX 4090', 'gpu'],
  ] as const) assert.equal(extractPartSpecs({ title }).specs.category, expected, title);
  assert.equal(extractPartSpecs({ title: 'Miscellaneous spare' }).specs.category, undefined);
});

test('exact identifiers retain punctuation, source, version and structured category', () => {
  const row = normalizeListing({
    externalId: 'sku', url: 'https://shop.example/part', price: 10, title: 'DDR5 2x16GB',
    identifiers: { mpn: 'TEST-32A.2' }, structured: { manufacturer: 'Fixture', category: 'memory' },
  }, { provider: { id: 'mock', name: 'Mock', tier: 'T1' }, kind: 'part' })!;
  assert.equal(row.specs.kind, 'part');
  if (row.specs.kind !== 'part') return;
  assert.equal(row.specs.attributeVersion, HARDWARE_PARSER_VERSION);
  assert.equal(row.specs.attributes?.['product.mpn'], 'TEST-32A.2');
  assert.equal(row.provenance?.category?.source, 'structured');
  assert.equal(row.provenance?.mpn?.source, 'structured');
  assert.equal(row.provenance?.['product.brand']?.source, 'structured');
  assert.equal(extractPartSpecs({ title: 'DDR5-6000 kit' }).specs.mpn, undefined);
});

test('conflicts invalidate affected paths without discarding unrelated evidence', () => {
  const { specs, provenance } = extractPartSpecs({
    category: 'memory', title: 'DDR5 2x16GB 1.35V', description: 'Tested voltage 1.25V',
    structured: { ECC: true, 'memory.ecc': false, capacity: '64 GB' },
  });
  assert.equal(specs.memory?.totalGB, 64);
  for (const field of ['memory.ecc', 'memory.voltageV', 'memory.modules', 'memory.moduleGB']) {
    assert.ok(specs.attributeConflicts?.includes(field), field);
    assert.equal(specs.attributes?.[field], undefined);
    assert.equal(provenance[field], undefined);
  }
  assert.equal(specs.memory?.modules, undefined);
  assert.equal(specs.memory?.type, 'DDR5');
});

test('field boundaries reject wrong units, invalid counts and unrecognized keys', () => {
  const { specs } = extractPartSpecs({ category: 'memory', title: 'Kit', structured: {
    'memory.modules': 1.2, 'memory.voltageV': '12V', 'memory.speedMTs': '3100 MHz',
    'memory.type': 'unknown', 'memory.rank': 'TBD', notes: 'Private', 'cpu.cores': 8,
  } });
  assert.deepEqual(specs.attributes, {});
  const disk = extractPartSpecs({ category: 'storage', title: '1TB M.2 SSD PCIe 4.0' });
  assert.equal(disk.specs.storage?.interface, undefined);
  assert.equal(disk.specs.storage?.media, undefined);
  assert.equal(disk.specs.storage?.formFactor, undefined);
});

test('abstaining readers do not leak ambiguous values through legacy fields', () => {
  const kit = extractPartSpecs({ category: 'memory', title: 'DDR5 2 x 16GB Intel XMP AMD EXPO' });
  assert.equal(kit.specs.quantity, undefined);
  assert.equal(kit.specs.brand, undefined);
  assert.equal(kit.specs.memory?.modules, 2);
  const cooler = extractPartSpecs({ category: 'cpu_cooler', title: 'Thermalright CPU cooler',
    structured: { socket: 'AM4 / AM5' } });
  assert.equal(cooler.specs.brand, 'Thermalright');
  assert.equal(cooler.specs.attributes?.['cooler.socket'], undefined);
  const gpu = extractPartSpecs({ category: 'gpu', title: 'Model: RTX 4070 Ti SUPER 8GB/16GB' });
  assert.equal(gpu.specs.model, undefined);
  assert.equal(gpu.specs.gpu?.vramGB, undefined);
  assert.equal(gpu.provenance['gpu.vramGB'], undefined);
  assert.equal(extractPartSpecs({ category: 'storage', title: 'SSD', structured: { capacity: '1,000 GB' } }).specs.storage, undefined);
  assert.equal(extractPartSpecs({ category: 'storage', title: '1TB/2TB NVMe SSD' }).specs.storage, undefined);
  assert.equal(extractPartSpecs({ category: 'psu', title: '750W/850W PSU' }).specs.psu?.watts, undefined);
  assert.equal(extractPartSpecs({ category: 'motherboard', title: 'AM4/AM5 board' }).specs.motherboard?.socket, undefined);
  const conflict = extractPartSpecs({ category: 'memory', title: 'Memory', structured: { profile: 'EXPO', EXPO: false } });
  assert.ok(conflict.specs.attributeConflicts?.includes('memory.profile'));
  assert.equal(conflict.specs.memory?.profile, undefined);
});
