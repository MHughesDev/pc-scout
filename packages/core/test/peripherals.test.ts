import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPartSpecs } from '../src/parse/specs.js';
import { peripherals } from '../src/hardware/peripherals.js';

// Synthetic, category-tagged listings, independent of the provider catalog.
const cases = {
  monitor: [
    '34" 3440×1440 21:9 165 Hz QD-OLED 0.03ms 1800R curved VESA 100x100 HDMI 90W USB-C PD',
    { 'display.sizeInches': 34, 'display.width': 3440, 'display.height': 1440, 'display.aspect': '21:9',
      'display.refreshHz': 165, 'display.panel': 'QD-OLED', 'display.responseMs': 0.03,
      'display.curvatureR': 1800, 'display.curved': true, 'display.vesa': '100x100', 'display.usbcPowerW': 90 },
  ],
  networking: [
    '2-port NIC 10GbE Intel X550 RJ-45 PCIe 3.0 x4 no PoE',
    { 'network.class': 'nic', 'network.speed': '10GBE', 'network.ports': 2, 'network.interface': 'RJ45',
      'network.pcieGen': 3, 'network.pcieLanes': 4, 'network.poe': false },
  ],
  sound_card: [
    'PCIe x1 sound card 5.1 surround 24-bit 192 kHz 110 dB SNR',
    { 'sound_card.pcieLanes': 1, 'sound_card.channels': '5.1', 'sound_card.bitDepth': 24,
      'sound_card.sampleRateKHz': 192, 'sound_card.snrDb': 110 },
  ],
  capture_card: [
    'USB capture card HDMI 4K60 passthrough, record 1080p60',
    { 'capture_card.captureMode': '1080p60', 'capture_card.passthrough': true, 'capture_card.hdmi': true },
  ],
  optical_drive: [
    'External USB Blu-ray writer tray loading',
    { 'optical_drive.external': true, 'optical_drive.interface': 'USB', 'optical_drive.format': 'Blu-ray', 'optical_drive.writer': true },
  ],
  controller_card: [
    '8 port HBA IT-flashed PCIe Gen 4 x8 SAS 12Gb/s SFF-8643',
    { 'controller_card.type': 'HBA', 'controller_card.mode': 'IT', 'controller_card.pcieLanes': 8,
      'controller_card.sasRateGbps': 12, 'controller_card.connector': 'SFF-8643' },
  ],
  laptop_parts: [
    'Laptop battery for Lenovo ThinkPad T480 11.4 V 48Wh',
    { 'laptop_parts.type': 'Battery', 'laptop_parts.claimedModel': 'Lenovo ThinkPad T480',
      'laptop_parts.voltage': 11.4, 'laptop_parts.batteryWh': 48 },
  ],
  server_parts: [
    '2U server 12-bay hot swap SAS backplane',
    { 'server_parts.type': 'Backplane', 'server_parts.bays': 12, 'server_parts.rackUnits': 2, 'server_parts.hotSwap': true },
  ],
  thermal: [
    '1.5 mm thermal pad 12.8 W/m·K electrically non-conductive',
    { 'thermal.type': 'Pad', 'thermal.thicknessMm': 1.5, 'thermal.conductivity': 12.8, 'thermal.electricallyConductive': false },
  ],
  ups: [
    'Line-interactive UPS 1.5kVA 900W 8 outlets pure sine wave',
    { 'ups.topology': 'Line interactive', 'ups.va': 1500, 'ups.watts': 900, 'ups.outlets': 8, 'ups.waveform': 'Pure sine' },
  ],
  cables_adapters: [
    'Active 6 ft HDMI to DisplayPort cable 48 Gbps',
    { 'cables_adapters.hdmi': true, 'cables_adapters.displayPort': true, 'cables_adapters.lengthM': 1.8288,
      'cables_adapters.rateGbps': 48, 'cables_adapters.active': true },
  ],
  os_software: [
    'Windows 11 Pro OEM x64 license 1 PC',
    { 'os_software.product': 'Windows 11', 'os_software.edition': 'Pro', 'os_software.license': 'OEM', 'os_software.devices': 1 },
  ],
  keyboard: [
    '65% keyboard Cherry MX Red ANSI hot-swappable Bluetooth 1000Hz',
    { 'peripheral.size': '65%', 'peripheral.switchType': 'Cherry MX Red', 'peripheral.layout': 'ANSI',
      'peripheral.hotswap': true, 'peripheral.wireless': true, 'peripheral.pollingHz': 1000 },
  ],
  mouse: [
    'Wired-only mouse PixArt PAW3395 26,000 DPI 58.5g 5 buttons',
    { 'peripheral.wireless': false, 'peripheral.sensor': 'PixArt PAW3395', 'peripheral.dpi': 26000,
      'peripheral.weightG': 58.5, 'peripheral.buttons': 5 },
  ],
  headset: [
    'Over-ear Bluetooth headset with 50mm drivers 32Ω no mic',
    { 'headset.driverMm': 50, 'headset.design': 'Over ear', 'headset.impedance': 32, 'headset.microphone': false },
  ],
  microphone: [
    'USB and XLR dynamic supercardioid microphone 48kHz',
    { 'microphone.usb': true, 'microphone.xlr': true, 'microphone.transducer': 'Dynamic',
      'microphone.pattern': 'Supercardioid', 'microphone.sampleRateKHz': 48 },
  ],
  webcam: [
    'Webcam 1920x1080 60fps FOV 90° fixed focus privacy shutter',
    { 'webcam.width': 1920, 'webcam.height': 1080, 'webcam.fps': 60, 'webcam.fov': 90,
      'webcam.autofocus': false, 'webcam.privacyShutter': true },
  ],
  speakers: [
    'Bluetooth 2.1 speakers 80 W peak 40W RMS with subwoofer',
    { 'speakers.channels': '2.1', 'speakers.rmsW': 40, 'speakers.subwoofer': true, 'peripheral.bluetooth': true },
  ],
  external_storage: [
    '2TB external SSD USB 3.2 Gen 2 IP67 1050 MB/s read, 950 MB/s write',
    { 'external_storage.type': 'SSD', 'storage.capacityGB': 2000, 'storage.readMBs': 1050,
      'storage.writeMBs': 950, 'external_storage.usbVersion': '3.2 Gen 2', 'external_storage.ruggedRating': 'IP67' },
  ],
  docking_station: [
    'Dual monitor Thunderbolt 4 docking station HDMI 100W PD RJ45',
    { 'docking_station.displays': 2, 'docking_station.thunderboltGen': 4,
      'docking_station.usbcPowerW': 100, 'docking_station.ethernet': true, 'docking_station.hdmi': true },
  ],
  kvm: [
    'HDMI KVM for 4 PCs 2 displays with EDID emulation USB 3.0',
    { 'kvm.hosts': 4, 'kvm.displays': 2, 'kvm.edid': true, 'kvm.usbVersion': '3.0' },
  ],
  other: [
    'Black gamepad 2-pack 150 g 1-year warranty',
    { 'other.type': 'Controller', 'other.color': 'Black', 'other.packCount': 2, 'other.weightG': 150, 'other.warrantyYears': 1 },
  ],
} as const satisfies Record<keyof typeof peripherals, readonly [string, Record<string, string | number | boolean>]>;

for (const category of Object.keys(cases) as (keyof typeof cases)[]) {
  test(category + ' reports only independently sourced fields', () => {
    const [title, expected] = cases[category];
    const { specs, provenance } = extractPartSpecs({ title, category });
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(specs.attributes?.[key], value, key);
      assert.equal(provenance[key]?.source, 'title', key);
    }
    for (const [key, field] of Object.entries(peripherals[category])) {
      assert.equal(field.read('Details not available'), undefined, key);
    }
  });
}

test('ambiguous modes, units and accessory limits stay unknown', () => {
  const p = peripherals;
  assert.equal(p.external_storage['storage.capacityGB'].read('NVMe enclosure up to 8TB'), undefined);
  assert.equal(p.external_storage['storage.capacityGB'].read('External SSD 2TB or 4TB'), undefined);
  assert.equal(p.external_storage['storage.capacityGB'].read('Portable SSD 10 GB/s'), undefined);
  assert.equal(p.external_storage['storage.readMBs'].read('500 Mb/s read'), undefined);
  assert.equal(p.external_storage['storage.writeMBs'].read('Read 1050 MB/s Write 950 MB/s'), 950);
  assert.equal(p.external_storage['storage.capacityGB'].read('2TB SSD up to 1000MB/s read'), 2000);
  assert.equal(p.docking_station['docking_station.usbcPowerW'].read('USB-C dock with 120W AC adapter'), undefined);
  assert.equal(p.kvm['kvm.hosts'].read('Four-port KVM with 4 USB ports'), undefined);
  assert.equal(p.kvm['kvm.edid'].read('EDID pass-through'), undefined);
  assert.equal(p.capture_card['capture_card.captureMode'].read('4K60 passthrough'), undefined);
  assert.equal(p.ups['ups.watts'].read('1500 VA UPS'), undefined);
  assert.equal(p.ups['ups.va'].read('1,500 VA UPS 900 W'), 1500);
  assert.equal(p.speakers['speakers.rmsW'].read('50W peak'), undefined);
  assert.equal(p.monitor['display.width'].read('4K VESA 400x400'), undefined);
  assert.equal(p.monitor['display.refreshHz'].read('60Hz or 90Hz'), undefined);
  assert.equal(p.monitor['display.curved'].read('No curved panel'), false);
  assert.equal(p.keyboard['peripheral.hotswap'].read('Non-hot-swap keyboard'), false);
  assert.equal(p.mouse['peripheral.wireless'].read('No Bluetooth'), undefined);
  assert.equal(p.mouse['peripheral.wireless'].read('Bluetooth and wired modes'), true);
  assert.equal(p.headset['headset.microphone'].read('Optional microphone'), undefined);
  assert.equal(p.microphone['microphone.sampleRateKHz'].read('20Hz–20kHz'), undefined);
  assert.equal(p.controller_card['controller_card.pcieLanes'].read('PCIe 4.0 HBA'), undefined);
});

test('provider aliases and description evidence resolve independently', () => {
  const { specs, provenance } = extractPartSpecs({
    title: 'Monitor', category: 'monitor', description: 'VESA 75 × 75 mm',
    structured: { 'Refresh rate': '165 Hz', 'Panel type': 'IPS' },
  });
  assert.equal(specs.attributes?.['display.refreshHz'], 165);
  assert.equal(provenance['display.refreshHz']?.source, 'structured');
  assert.equal(specs.attributes?.['display.panel'], 'IPS');
  assert.equal(provenance['display.panel']?.source, 'structured');
  assert.equal(specs.attributes?.['display.vesa'], '75x75');
  assert.equal(provenance['display.vesa']?.source, 'description');
});
