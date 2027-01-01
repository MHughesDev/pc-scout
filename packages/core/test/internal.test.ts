import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPartSpecs } from '../src/index.js';
import type { PartCategory } from '../src/index.js';

// Synthetic listings exercise text interpretation. They are neither catalog
// specifications nor evidence that any SKU supports a particular build.
function check(category: PartCategory, title: string, expected: Record<string, unknown>) {
  const { specs, provenance } = extractPartSpecs({ category, title });
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(specs.attributes?.[key], value, key + ' in ' + title);
    if (value !== undefined) assert.equal(provenance[key]?.source, 'title', key);
  }
}

test('kit layout, timing, rank, profiles and ECC are independent dimensions', () => {
  check('memory', 'DDR5-6000 32GB (2×16GB) UDIMM 288-pin 1Rx8 CL30-38-38-96 non-ECC On-Die ECC AMD EXPO v1.1 Intel XMP 3.0 1.35V RGB', {
    'memory.totalGB': 32, 'memory.modules': 2, 'memory.moduleGB': 16,
    'memory.type': 'DDR5', 'memory.formFactor': 'UDIMM', 'memory.pins': 288,
    'memory.speedMTs': 6000, 'memory.rank': '1R', 'memory.deviceWidth': 8,
    'memory.cas': 30, 'memory.timings': '30-38-38-96', 'memory.voltageV': 1.35,
    'memory.profile': 'XMP + EXPO', 'memory.expoVersion': '1.1', 'memory.xmpVersion': '3.0',
    'memory.xmp': true, 'memory.expo': true, 'memory.ecc': false, 'memory.onDieEcc': true,
    'memory.registered': false, 'memory.rgb': true,
  });
  check('memory', '32GB x 4 DDR4 3200 MT/s 2Rx4 ECC Registered RDIMM 1,2 V', {
    'memory.modules': 4, 'memory.moduleGB': 32, 'memory.totalGB': 128,
    'memory.rank': '2R', 'memory.deviceWidth': 4, 'memory.registered': true,
    'memory.speedMTs': 3200, 'memory.ecc': true, 'memory.voltageV': 1.2,
  });
  check('memory', 'DDR5 SO-DIMM 16GB 2400 MHz On-Die ECC', {
    'memory.formFactor': 'SODIMM', 'memory.totalGB': 16, 'memory.clockMHz': 2400,
    'memory.modules': undefined, 'memory.ecc': undefined, 'memory.speedMTs': undefined,
  });
  check('memory', 'Dual rank DDR5 16GB or 32GB 1.1V / 1.35V', {
    'memory.rank': '2R', 'memory.totalGB': undefined, 'memory.voltageV': undefined,
    'memory.modules': undefined, 'memory.registered': undefined,
  });
  check('memory', '2x16GB DDR5 + 2x1TB SSD', {
    'memory.totalGB': undefined, 'memory.modules': undefined,
  });
});

test('part-specific source and unit evidence survives normalization', () => {
  const { specs, provenance } = extractPartSpecs({
    category: 'memory', title: 'DDR5 memory kit', description: 'Dual rank 1.35 V',
    structured: { 'Number of modules': 2, 'CAS latency': 'CL36', 'Tested voltage': '1.25V', 'ECC': false },
  });
  assert.equal(specs.attributes?.['memory.voltageV'], 1.25);
  assert.equal(specs.attributes?.['memory.modules'], 2);
  assert.equal(specs.attributes?.['memory.cas'], 36);
  assert.equal(specs.attributes?.['memory.ecc'], false);
  assert.equal(provenance['memory.voltageV']?.source, 'structured');
  assert.equal(provenance['memory.rank']?.source, 'description');
  assert.equal(provenance['memory.type']?.source, 'title');
});

test('explicit processor, graphics, and board fields do not inherit model defaults', () => {
  check('cpu', 'Socket AM5 16-core 32 threads Base clock 4.3 GHz Boost clock 5.7 GHz 170W TDP 64MB L3 cache DDR5', {
    'cpu.socket': 'AM5', 'cpu.cores': 16, 'cpu.threads': 32,
    'cpu.baseClockGHz': 4.3, 'cpu.boostClockGHz': 5.7, 'cpu.tdp': 170, 'cpu.l3MB': 64, 'cpu.memoryType': 'DDR5',
  });
  check('cpu', 'Ryzen 9 9950X', {
    'cpu.model': 'Ryzen 9 9950X', 'cpu.socket': undefined, 'cpu.igpu': undefined, 'cpu.cores': undefined,
  });
  check('gpu', 'RTX 4070 Ti SUPER', { 'gpu.model': 'RTX 4070 TI SUPER', 'gpu.vramGB': undefined });
  check('gpu', '16GB GDDR6X PCIe 4.0 x16 length 310.5mm height 123mm 2.5-slot 1 x 12V-2x6 3 x DisplayPort 1x HDMI minimum PSU 750W TGP 285 W', {
    'gpu.vramGB': 16, 'gpu.vramType': 'GDDR6X', 'gpu.pcieGen': 4, 'gpu.pcieLanes': 16,
    'gpu.lengthMm': 310.5, 'gpu.heightMm': 123, 'gpu.slots': 2.5,
    'gpu.connectors12v2x6': 1, 'gpu.connectors12vhpwr': undefined, 'gpu.displayPorts': 3,
    'gpu.hdmiPorts': 1, 'gpu.minPsuW': 750, 'gpu.boardPowerW': 285,
  });
  check('motherboard', 'ATX X870E Socket AM5 4x DDR5 UDIMM, Maximum Memory Capacity 256GB 2 free DIMM slots 4x M.2 3x PCI-E x16 slots 4x SATA 2.5GbE Wi-Fi 7 current BIOS 1A20 Rev 1.2', {
    'motherboard.chipset': 'X870E', 'motherboard.socket': 'AM5', 'motherboard.memorySlots': 4,
    'motherboard.memoryType': 'DDR5', 'motherboard.memoryFormFactor': 'UDIMM',
    'motherboard.freeMemorySlots': 2, 'motherboard.maxMemoryGB': 256, 'motherboard.m2Slots': 4,
    'motherboard.sataPorts': 4, 'motherboard.pcieX16Slots': 3, 'motherboard.freePcieX16Slots': undefined,
    'motherboard.biosVersion': '1A20', 'motherboard.revision': '1.2', 'motherboard.wifiStandard': '7',
  });
  check('motherboard', 'Z790 motherboard 4 DIMM slots, requires BIOS 1701', {
    'motherboard.socket': undefined, 'motherboard.freeMemorySlots': undefined, 'motherboard.biosVersion': undefined,
  });
});

test('storage protocol, physical format, lanes, and cache require separate evidence', () => {
  check('storage', '2TB M.2 2280 NVMe SSD PCIe 4.0 x4 M-key TLC 1200 TBW Read 7000 MB/s Write 6500 MB/s DRAM-less', {
    'storage.capacityGB': 2000, 'storage.formFactor': 'M.2 2280', 'storage.protocol': 'NVMe',
    'storage.interface': 'PCIe 4.0 x4', 'storage.m2Key': 'M', 'storage.nand': 'TLC',
    'storage.tbw': 1200, 'storage.readMBs': 7000, 'storage.writeMBs': 6500, 'storage.dramCache': false,
  });
  check('storage', '1TB M.2 SSD PCIe Gen 4', {
    'storage.formFactor': undefined, 'storage.protocol': undefined, 'storage.media': undefined,
    'storage.pcieGen': 4, 'storage.pcieLanes': undefined, 'storage.interface': undefined,
  });
  check('storage', '3.5" SATA HDD 4TB 7200 RPM', {
    'storage.formFactor': '3.5"', 'storage.media': 'hdd', 'storage.protocol': 'SATA', 'storage.rpm': 7200,
  });
});

test('power plugs have independent roles and explicit connector counts', () => {
  check('psu', '1000W SFX-L 80 Plus Platinum fully modular ATX 3.1 1×12V-2x6 3x PCIe 6+2-pin 2× EPS 8-pin 8x SATA power 24-pin ATX', {
    'psu.watts': 1000, 'psu.efficiency': '80+ Platinum', 'psu.formFactor': 'SFX-L',
    'psu.modularity': 'Full', 'psu.atxVersion': '3.1', 'psu.mainPower': '24-pin',
    'psu.connectors12v2x6': 1, 'psu.connectors12vhpwr': undefined, 'psu.connectorsEps8Pin': 2,
    'psu.connectors8Pin': 3, 'psu.sataPower': 8, 'psu.connectors6Pin': undefined,
  });
  check('psu', 'ATX 3.1 12VHPWR 2x EPS 8-pin', {
    'psu.formFactor': undefined, 'psu.connectors12vhpwr': undefined, 'psu.connectors8Pin': undefined,
  });
});

test('chassis clearance, cooler height, radiator size and fan dimensions do not bleed together', () => {
  check('case', 'Mid-tower Micro-ATX PC case GPU clearance 380 mm CPU cooler height 160 mm PSU length 200 mm 360mm radiator 2x 3.5" bays', {
    'case.motherboardFormFactor': 'Micro-ATX', 'case.maxGpuMm': 380, 'case.maxCoolerMm': 160,
    'case.maxPsuMm': 200, 'case.radiatorMm': 360, 'case.bays35': 2,
  });
  check('cpu_cooler', 'AM5 air cooler height 154mm 2x 120mm PWM fans 24 dBA 6 heatpipes', {
    'cooler.type': 'Air', 'cooler.socket': 'AM5', 'cooler.heightMm': 154, 'cooler.fanCount': 2,
    'cooler.fanSizeMm': 120, 'cooler.heatPipes': 6, 'cooler.noiseDba': 24, 'cooler.radiatorMm': undefined,
  });
  check('cpu_cooler', 'AM5/LGA1700 AIO 360mm radiator 3x120mm fans', {
    'cooler.socket': undefined, 'cooler.radiatorMm': 360,
  });
  check('case_fan', '120mm case fan 25mm thick, 1800 RPM, 54.3 CFM, 2.1 mmH2O, 21.2 dB(A), 4-pin PWM 3-pack non-RGB', {
    'fan.sizeMm': 120, 'fan.thicknessMm': 25, 'fan.rpmMax': 1800, 'fan.cfm': 54.3,
    'fan.staticPressure': 2.1, 'fan.noiseDba': 21.2, 'fan.connector': '4-pin', 'fan.pwm': true,
    'fan.packCount': 3, 'fan.rgb': false,
  });
});

test('multiple options, clocks and ambiguous punctuation cannot quietly change capacities or rates', () => {
  check('memory', '4GB/8GB/16GB DDR5 5600 MHz non-registered', {
    'memory.totalGB': undefined, 'memory.registered': false, 'memory.speedMTs': undefined, 'memory.clockMHz': 5600,
  });
  check('gpu', '8GB/16GB GDDR6', { 'gpu.vramGB': undefined });
  check('storage', '1TB/2TB NVMe SSD', { 'storage.capacityGB': undefined });
  check('storage', '1,000 GB SSD', { 'storage.capacityGB': undefined });
  check('storage', '3.5-inch HDD 1.5TB', { 'storage.capacityGB': 1500, 'storage.formFactor': '3.5"' });
});
