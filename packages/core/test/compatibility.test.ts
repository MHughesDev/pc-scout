import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessCompatibility, assessListingCompatibility, compatibilityTargets } from '../src/compatibility/index.js';
import type { CompatibilityField } from '../src/compatibility/index.js';
import type { Listing } from '../src/types/listing.js';
import type { PartCategory } from '../src/taxonomy/categories.js';
import { PART_CATEGORIES } from '../src/taxonomy/categories.js';

type Values = Record<string, CompatibilityField['value']>;
const claims = (values: Values): CompatibilityField[] => Object.entries(values).map(([field, value]) => ({
  field, value, source: 'https://vendor.example/support', verifiedMs: 1, license: 'test fixture', confidence: 1,
}));
const status = (category: PartCategory, values: Values) => assessCompatibility(category, claims(values)).status;

const cpu = {
  'cpu.socket': 'AM5', 'cpu.model': 'Chip 7-F',
  'motherboard.socket': 'AM5', 'motherboard.model': 'Main ABC',
  'motherboard.chipset': 'B9', 'motherboard.revision': '1.1', 'motherboard.biosVersion': 'F22a',
  'support.cpuModel': 'Chip 7-F', 'support.chipset': 'B9', 'support.chipsetSupported': true,
  'support.boardModel': 'Main ABC', 'support.revision': '1.1', 'support.biosVersion': 'F22a', 'support.cpuSupported': true,
};

test('matching socket needs an exact chipset, product, revision and installed firmware record', () => {
  assert.equal(status('cpu', cpu), 'compatible');
  assert.equal(status('cpu', { 'cpu.socket': 'AM5', 'motherboard.socket': 'AM5' }), 'unknown');
  for (const field of ['support.boardModel', 'support.revision', 'support.cpuModel', 'support.chipset', 'support.biosVersion']) {
    assert.equal(status('cpu', { ...cpu, [field]: 'F99' }), 'unknown', field);
  }
  assert.equal(status('cpu', { ...cpu, 'support.chipsetSupported': false }), 'incompatible');
  assert.equal(status('cpu', { ...cpu, 'support.cpuSupported': false }), 'incompatible');
  const bad = assessCompatibility('cpu', claims({ 'cpu.socket': 'AM5', 'motherboard.socket': 'AM4' }));
  assert.equal(bad.status, 'incompatible');
  const socket = bad.checks.find(c => c.id === 'socket')!;
  assert.deepEqual(socket.evidence.map(e => e.value), ['AM5', 'AM4']);
  assert.match(socket.reason, /AM5.*AM4/);
  assert.equal(socket.evidence[1]!.source, 'https://vendor.example/support');
  assert.equal(status('motherboard', { ...cpu, 'motherboard.formFactor': 'ATX', 'case.motherboardFormFactor': 'Mini-ITX' }), 'incompatible');
});

const memory = {
  'memory.type': 'DDR5', 'memory.modules': 2, 'memory.moduleGB': 16, 'memory.totalGB': 32,
  'memory.ecc': false, 'memory.registered': false, 'memory.formFactor': 'UDIMM', 'memory.rank': '1R',
  'memory.profile': 'XMP + EXPO', 'memory.speedMTs': 6000, 'memory.voltageV': 1.35,
  'motherboard.memoryType': 'DDR5', 'cpu.memoryType': 'DDR5', 'motherboard.memoryFormFactor': 'UDIMM',
  'motherboard.ecc': false, 'motherboard.registered': false, 'motherboard.memoryRank': '1R',
  'motherboard.maxMemoryGB': 128, 'cpu.maxMemoryGB': 64, 'motherboard.maxModuleGB': 32,
  'system.retainedMemoryGB': 32, 'motherboard.freeMemorySlots': 2, 'motherboard.memoryProfile': 'EXPO',
  'motherboard.maxMemoryMTs': 6000, 'motherboard.maxMemoryVoltageV': 1.35,
};

test('RAM mode, kit, occupancy, capacity, rank and profile constraints use independent evidence', () => {
  assert.equal(status('memory', memory), 'compatible');
  for (const [field, value] of Object.entries({
    'memory.type': 'DDR4', 'memory.formFactor': 'SODIMM', 'memory.ecc': true, 'memory.registered': true,
    'memory.rank': '2R', 'memory.profile': 'XMP', 'memory.voltageV': 1.4, 'memory.speedMTs': 6200,
    'system.retainedMemoryGB': 48, 'motherboard.freeMemorySlots': 1, 'motherboard.maxModuleGB': 8,
  })) assert.equal(status('memory', { ...memory, [field]: value }), 'incompatible', field);
  assert.equal(status('memory', { ...memory, 'memory.totalGB': 16 }), 'unknown');
  assert.equal(status('memory', { ...memory, 'memory.modules': 1.5 }), 'unknown');
  assert.equal(status('memory', { ...memory, 'memory.profile': 'unknown' }), 'unknown');
  assert.equal(status('memory', { ...memory, 'memory.formFactor': 'DIMM' }), 'unknown');
  assert.equal(status('memory', { ...memory, 'memory.speedMTs': NaN }), 'unknown');
  assert.equal(status('memory', { ...memory, 'motherboard.freeMemorySlots': -1 }), 'unknown');
  assert.equal(status('memory', { ...memory, 'motherboard.freeMemorySlots': 0 }), 'incompatible');
});

test('missing provenance, conflicting catalog rows and irrelevant evidence never yield a pass', () => {
  const rows = claims(memory);
  const first = rows[0]!;
  for (const patch of [{ conflict: true }, { confidence: 0 }, { confidence: Infinity }, { verifiedMs: 0 },
    { source: '' }, { source: 'user' }, { source: 'https://name:secret@example.org' }, { license: '' }]) {
    assert.equal(assessCompatibility('memory', [{ ...first, ...patch }, ...rows.slice(1)]).status, 'unknown');
  }
  const conflict = assessCompatibility('memory', [...rows, { ...first, value: 'DDR4' }]);
  assert.equal(conflict.status, 'unknown');
  assert.match(conflict.checks.find(c => c.id === 'generation')!.reason, /Conflicting memory.type/);
  assert.equal(assessCompatibility('memory', [...rows, first]).status, 'compatible');
  assert.equal(assessCompatibility('memory', rows.slice(1)).status, 'unknown');
  assert.equal(assessCompatibility('other', rows).status, 'unknown');
});

const gpu = {
  'gpu.lengthMm': 310, 'gpu.heightMm': 120, 'gpu.slots': 2.5, 'gpu.minPsuW': 650,
  'gpu.connectors8Pin': 2, 'gpu.connectors6Pin': 0, 'gpu.connectors12vhpwr': 0, 'gpu.connectors12v2x6': 0,
  'available.connectors8Pin': 2, 'available.connectors6Pin': 0, 'available.connectors12vhpwr': 0, 'available.connectors12v2x6': 0,
  'case.maxGpuMm': 310, 'case.maxGpuHeightMm': 125, 'case.maxGpuSlots': 3, 'motherboard.freePcieX16Slots': 1,
  'gpu.pcieLanes': 16, 'slot.pcieLanes': 16,
  'psu.watts': 750, 'system.requiredPsuW': 750,
};

test('GPU needs simultaneous slot, clearance, total power and distinct free connector evidence', () => {
  assert.equal(status('gpu', gpu), 'compatible');
  for (const [field, value] of Object.entries({ 'case.maxGpuMm': 309, 'case.maxGpuHeightMm': 119, 'case.maxGpuSlots': 2,
    'motherboard.freePcieX16Slots': 0, 'slot.pcieLanes': 8, 'system.requiredPsuW': 850, 'gpu.minPsuW': 1000, 'available.connectors8Pin': 1,
    'gpu.connectors12v2x6': 1 })) assert.equal(status('gpu', { ...gpu, [field]: value }), 'incompatible', field);
  const { 'gpu.connectors6Pin': _missing, ...partial } = gpu;
  assert.equal(status('gpu', partial), 'unknown');
  assert.equal(status('psu', { 'psu.lengthMm': 180, 'case.maxPsuMm': 160 }), 'incompatible');
  assert.equal(status('psu', { 'system.connectorsEps8Pin': 2, 'psu.connectors8Pin': 2, 'psu.connectorsEps8Pin': 1 }), 'incompatible');
});

test('M.2 checks protocol, key, length and active slots separately from bay drives', () => {
  const m2 = { 'storage.protocol': 'NVMe', 'storage.m2Key': 'M', 'storage.formFactor': 'M.2 2280',
    'slot.protocol': 'NVMe', 'slot.formFactor': 'M.2 2280', 'slot.m2Key': 'M', 'motherboard.freeM2Slots': 1 };
  assert.equal(status('storage', m2), 'compatible');
  assert.equal(status('storage', { ...m2, 'slot.protocol': 'SATA' }), 'incompatible');
  assert.equal(status('storage', { ...m2, 'slot.formFactor': 'M.2 2230' }), 'incompatible');
  assert.equal(status('storage', { ...m2, 'slot.m2Key': 'B' }), 'incompatible');
  assert.equal(status('storage', { ...m2, 'slot.m2Key': 'B', 'storage.m2Key': 'B+M' }), 'compatible');
  assert.equal(status('storage', { ...m2, 'slot.protocol': 'SATA', 'storage.m2Key': 'B+M' }), 'incompatible');
  assert.equal(status('storage', { ...m2, 'motherboard.freeM2Slots': 0 }), 'incompatible');
  const drive = { 'storage.protocol': 'SATA', 'slot.protocol': 'SATA', 'storage.formFactor': '2.5"',
    'slot.formFactor': '2.5"', 'slot.freePorts': 1, 'case.freeBays': 1 };
  assert.equal(status('storage', drive), 'unknown');
  assert.equal(status('storage', { ...drive, 'available.drivePower': 1 }), 'compatible');
});

test('cooler branches, partial constraints and unsupported categories report their limits', () => {
  const cooler = { 'cooler.socket': 'AM5', 'cpu.socket': 'AM5', 'cooler.heightMm': 170, 'case.maxCoolerMm': 165 };
  assert.equal(status('cpu_cooler', cooler), 'unknown');
  assert.equal(status('cpu_cooler', { ...cooler, 'cooler.type': 'Air' }), 'incompatible');
  assert.equal(status('cpu_cooler', { ...cooler, 'cooler.type': 'AIO liquid', 'cooler.radiatorMm': 240,
    'case.radiatorMm': 240 }), 'compatible');
  assert.equal(status('networking', { 'network.pcieLanes': 8, 'slot.pcieLanes': 4 }), 'incompatible');
  assert.equal(status('networking', { 'network.pcieLanes': 8, 'slot.pcieLanes': 8, 'slot.freeSlots': 1 }), 'unknown');
  assert.equal(status('kvm', { 'system.hosts': 4, 'kvm.hosts': 2 }), 'incompatible');
  assert.equal(status('case_fan', { 'fan.thicknessMm': 30, 'case.maxFanThicknessMm': 25 }), 'incompatible');
  assert.equal(status('case', { 'psu.formFactor': 'ATX', 'case.psuFormFactor': 'SFX' }), 'incompatible');
  assert.equal(status('other', { 'other.weightG': 200, 'mount.maxWeightG': 180 }), 'incompatible');
});

test('every part category has a scoped check and fails closed with absent evidence', () => {
  for (const category of PART_CATEGORIES) {
    assert.ok(compatibilityTargets(category).length, category);
    assert.equal(assessCompatibility(category, []).status, 'unknown', category);
  }
  assert.equal(status('mouse', { 'required.peripheral.bluetooth': true, 'peripheral.bluetooth': false }), 'incompatible');
  assert.equal(status('mouse', { 'required.peripheral.bluetooth': true, 'peripheral.bluetooth': true }), 'unknown');
  assert.equal(status('sound_card', { 'slot.freeSlots': 0, 'sound_card.usb': true }), 'unknown');
});

test('listing assessments trust only the structured product side and expose editable host facts', () => {
  const product = Object.fromEntries(Object.entries(memory).filter(([name]) => name.startsWith('memory.')));
  const targets = compatibilityTargets('memory');
  assert.equal(new Set(targets.map(t => t.field)).size, targets.length);
  assert.ok(targets.every(t => !t.field.startsWith('memory.')));
  assert.equal(targets.find(t => t.field === 'motherboard.maxMemoryVoltageV')!.unit, 'V');
  const host = claims(memory).map(row => ({ ...row, source: 'user' }));
  const listing = {
    specs: { kind: 'part', category: 'memory', attributes: product }, id: 'fixture', fetchedAt: '2026-01-01T00:00:00Z',
    provenance: Object.fromEntries(['category', ...Object.keys(product)].map(name => [name, { source: 'structured', confidence: 0.98 }])),
  } as Pick<Listing, 'specs' | 'id' | 'fetchedAt' | 'provenance'>;
  const report = assessListingCompatibility(listing, host);
  assert.equal(report.status, 'compatible');
  assert.ok(report.checks[0]!.evidence.some(e => e.source === 'listing:fixture'));
  const inferred = { ...listing, provenance: { ...listing.provenance, 'memory.type': { source: 'inferred' as const, confidence: 1 } } };
  assert.equal(assessListingCompatibility(inferred, host).status, 'unknown');
  assert.equal(assessListingCompatibility({ ...listing, provenance: {} }, host).status, 'unknown');
  assert.equal(assessListingCompatibility({ ...listing, category: 'cpu' }, host).status, 'unknown');
});

test('unrecognized socket values and contradictory profile flags never confirm a fit', () => {
  const cooler = { 'cooler.type': 'Air', 'cooler.heightMm': 100, 'case.maxCoolerMm': 150 };
  for (const socket of ['mystery', 'AM4 / AM5', 'LGA9999', 'TBA']) {
    assert.equal(status('cpu_cooler', { ...cooler, 'cooler.socket': socket, 'cpu.socket': socket }), 'unknown');
  }
  assert.equal(status('cpu_cooler', { ...cooler, 'cooler.socket': 'LGA-1700', 'cpu.socket': 'LGA 1700' }), 'compatible');
  assert.equal(status('memory', { ...memory, 'memory.expo': false }), 'unknown');
  assert.equal(status('memory', { ...memory, 'motherboard.freeMemorySlots': 10000 }), 'unknown');
  assert.equal(status('gpu', { ...gpu, 'gpu.pcieLanes': 3 }), 'unknown');
});
