import { SOCKETS } from '../taxonomy/cpu.js';
import { MB_FORM_FACTORS, MEMORY_FORM_FACTORS, MEMORY_TYPES, PSU_FORM_FACTORS, STORAGE_FORM_FACTORS } from '../taxonomy/hardware.js';

// A rule owns its units, input metadata and predicate. The host form is
// derived from these same definitions. Product fields use PC-12 paths.
export type Value = string | number | boolean;
export interface CompatibilityTarget {
  field: string;
  label: string;
  kind: 'text' | 'number' | 'boolean';
  unit?: string;
  options?: string[];
  count?: boolean;
  zero?: boolean;
}

type Fact = CompatibilityTarget;
export interface Rule {
  id: string;
  label: string;
  inputs: Fact[];
  /** undefined means that the available facts cannot decide this check. */
  evaluate: (...values: Value[]) => boolean | undefined;
  when?: { input: Fact; applies: (value: Value) => boolean };
  note?: string;
}

// Use the same vocabulary for both sides. Two identical unsupported labels
// (for example two "unknown" sockets) are not an affirmative match.
const vocab = new Map<string, readonly string[]>();
function restrict(options: readonly string[], ...fields: string[]) {
  for (const field of fields) vocab.set(field, options);
}
restrict([...SOCKETS, 'AM2', 'AM2+', 'FM1', 'FM2', 'SP6'], 'cpu.socket', 'motherboard.socket', 'cooler.socket');
restrict(MEMORY_FORM_FACTORS, 'memory.formFactor', 'motherboard.memoryFormFactor');
restrict(MEMORY_TYPES, 'memory.type', 'motherboard.memoryType', 'cpu.memoryType');
restrict(['1R', '2R', '4R', '8R'], 'memory.rank', 'motherboard.memoryRank');
restrict(MB_FORM_FACTORS.filter(v => v !== 'Proprietary'), 'motherboard.formFactor', 'case.motherboardFormFactor');
restrict(PSU_FORM_FACTORS, 'psu.formFactor', 'case.psuFormFactor');
restrict(['10-pin', '20-pin', '24-pin'], 'motherboard.mainPower', 'system.mainPower', 'psu.mainPower');
restrict(['2-pin', '3-pin', '4-pin'], 'fan.connector', 'available.fanConnector');
restrict(STORAGE_FORM_FACTORS, 'storage.formFactor', 'slot.formFactor');

function text(field: string, label: string, ...options: string[]): Fact {
  const allowed = vocab.get(field) ?? options;
  return { field, label, kind: 'text', ...(allowed.length ? { options: [...allowed] } : {}) };
}
function size(field: string, label: string, unit: string, zero = false): Fact {
  return { field, label, kind: 'number', unit, zero };
}
function count(field: string, label: string, zero = true): Fact {
  return { field, label, kind: 'number', count: true, zero };
}
function flag(field: string, label: string): Fact {
  return { field, label, kind: 'boolean' };
}

const eq = (id: string, label: string, left: Fact, right: Fact): Rule =>
  ({ id, label, inputs: [left, right], evaluate: (a, b) => a === b });
const fits = (id: string, label: string, required: Fact, available: Fact): Rule =>
  ({ id, label, inputs: [required, available], evaluate: (a, b) => Number(a) <= Number(b) });
const present = (id: string, label: string, available: Fact): Rule =>
  ({ id, label, inputs: [available], evaluate: value => Number(value) > 0 });
const conditional = (input: Fact, applies: (value: Value) => boolean, check: Rule): Rule =>
  ({ ...check, when: { input, applies } });

// An approved tuple covers one exact row. A different row says nothing
// about support, and vendor firmware strings have no universal ordering.
const cpuSocket = text('cpu.socket', 'CPU socket');
const boardSocket = text('motherboard.socket', 'Motherboard socket');
const boardForm = text('motherboard.formFactor', 'Board form factor');
const caseBoard = text('case.motherboardFormFactor', 'Selected case mounting pattern');
const cpu: Rule[] = [
  eq('socket', 'CPU and motherboard socket', cpuSocket, boardSocket),
  {
    id: 'chipset', label: 'Chipset for this CPU', inputs: [
      text('motherboard.chipset', 'Board chipset'), text('support.chipset', 'Chipset in support record'),
      text('cpu.model', 'Exact CPU model'), text('support.cpuModel', 'CPU model in support record'),
      flag('support.chipsetSupported', 'Record confirms this CPU and chipset'),
    ],
    evaluate: (chipset, validated, model, cpuModel, supported) =>
      chipset === validated && model === cpuModel ? Boolean(supported) : undefined,
    note: 'Requires a support record for this exact CPU and chipset.',
  },
  {
    id: 'firmware', label: 'Board revision and installed firmware', inputs: [
      text('cpu.model', 'Exact CPU model'), text('support.cpuModel', 'CPU model in support record'),
      text('motherboard.model', 'Exact board model'), text('support.boardModel', 'Board model in support record'),
      text('motherboard.revision', 'Board revision'), text('support.revision', 'Board revision checked'),
      text('motherboard.biosVersion', 'Installed BIOS'), text('support.biosVersion', 'Exact BIOS checked'),
      flag('support.cpuSupported', 'Record confirms CPU support on this revision and BIOS'),
    ],
    evaluate: (cpu, targetCpu, board, targetBoard, rev, targetRev, bios, targetBios, supported) =>
      cpu === targetCpu && board === targetBoard && rev === targetRev && bios === targetBios
        ? Boolean(supported) : undefined,
    note: 'A different firmware, board, revision or processor leaves this combination unverified.',
  },
];
const boardMount = eq('mount', 'Motherboard mounting pattern', boardForm, caseBoard);
const boardPower = [
  eq('board-power', 'Mainboard power connector', text('motherboard.mainPower', 'Board main power connector'),
    text('psu.mainPower', 'Supplied board power connector')),
  fits('board-eps', 'CPU power plugs', count('motherboard.connectorsEps8Pin', 'Required EPS 8-pin plugs'),
    count('available.connectorsEps8Pin', 'Free EPS 8-pin plugs')),
];

const modules = count('memory.modules', 'Modules in kit', false);
const moduleGB = size('memory.moduleGB', 'Module capacity', 'GB');
const total = size('memory.totalGB', 'Kit capacity', 'GB');
const installed = size('system.retainedMemoryGB', 'Memory remaining after removal', 'GB', true);
const freeSlots = count('motherboard.freeMemorySlots', 'Free slots after removal');
const memoryType = text('memory.type', 'Kit memory type');
const profile = text('memory.profile', 'Kit profile', 'JEDEC', 'XMP', 'EXPO', 'XMP + EXPO');
const memory: Rule[] = [
  eq('generation', 'Memory generation', memoryType, text('motherboard.memoryType', 'Board memory generation')),
  eq('controller', 'CPU memory controller', memoryType, text('cpu.memoryType', 'Selected CPU memory generation')),
  {
    id: 'form', label: 'Module form factor', inputs: [
      text('memory.formFactor', 'Module form factor'),
      text('motherboard.memoryFormFactor', 'Supported module form factor'),
    ],
    evaluate: (part, host) => part === 'DIMM' || host === 'DIMM' ? undefined : part === host,
    note: 'Generic DIMM descriptions leave the exact format unknown.',
  },
  eq('ecc', 'Module ECC mode', flag('memory.ecc', 'Module ECC'),
    flag('motherboard.ecc', 'Selected supported ECC mode')),
  eq('registered', 'Registered or unbuffered', flag('memory.registered', 'Registered module'),
    flag('motherboard.registered', 'Selected supported registered mode')),
  eq('rank', 'Rank layout', text('memory.rank', 'Module rank'),
    text('motherboard.memoryRank', 'Validated module rank for this population')),
  {
    id: 'kit', label: 'Kit layout', inputs: [modules, moduleGB, total],
    evaluate: (n, capacity, gb) => Number(n) * Number(capacity) === gb ? true : undefined,
    note: 'Kit capacity and module layout disagree.',
  },
  fits('slots', 'Available memory slots', modules, freeSlots),
  fits('module', 'Capacity per module', moduleGB, size('motherboard.maxModuleGB', 'Maximum per slot', 'GB')),
  ...['motherboard', 'cpu'].map((prefix): Rule => ({
    id: prefix + '-capacity', label: prefix === 'cpu' ? 'CPU capacity limit' : 'Board capacity limit',
    inputs: [total, installed, size(prefix + '.maxMemoryGB', prefix === 'cpu' ? 'CPU maximum RAM' : 'Board maximum RAM', 'GB')],
    evaluate: (kit, retained, max) => Number(kit) + Number(retained) <= Number(max),
  })),
  {
    id: 'profile', label: 'Selected operating profile', inputs: [
      profile, text('motherboard.memoryProfile', 'Validated profile for this layout', 'JEDEC', 'XMP', 'EXPO', 'XMP + EXPO'),
    ],
    evaluate: (kit, validated) => String(kit).split(' + ').some(mode => String(validated).split(' + ').includes(mode)),
  },
  fits('speed', 'Requested transfer rate', size('memory.speedMTs', 'Requested rate', 'MT/s'),
    size('motherboard.maxMemoryMTs', 'Validated rate for this CPU, layout and profile', 'MT/s')),
  fits('voltage', 'Requested profile voltage', size('memory.voltageV', 'Requested voltage', 'V'),
    size('motherboard.maxMemoryVoltageV', 'Supported voltage ceiling for this mode', 'V')),
];

const connectors = [
  ['connectors6Pin', 'PCIe 6-pin'], ['connectors8Pin', 'PCIe 8-pin'],
  ['connectors12vhpwr', '12VHPWR'], ['connectors12v2x6', '12V-2x6'],
] as const;
function powerConnections(part: 'gpu' | 'system'): Rule[] {
  return connectors.map(([key, label]) => fits(key, label + ' power',
    count(part + '.' + key, 'Required ' + label + ' plugs'),
    count((part === 'gpu' ? 'available.' : 'psu.') + key, 'Free rated ' + label + ' plugs')));
}
const systemPower = size('system.requiredPsuW', 'Required PSU for planned system', 'W');
const psuPower = size('psu.watts', 'PSU rated output', 'W');
const power = fits('power', 'Planned system power', systemPower, psuPower);
const psuFit = [
  eq('psu-form', 'PSU mount', text('psu.formFactor', 'PSU form factor'), text('case.psuFormFactor', 'Case PSU mount')),
  fits('psu-length', 'PSU length', size('psu.lengthMm', 'PSU length', 'mm'),
    size('case.maxPsuMm', 'Usable PSU clearance', 'mm')),
];
const gpuFit = [
  fits('length', 'GPU length', size('gpu.lengthMm', 'Card length', 'mm'),
    size('case.maxGpuMm', 'Available card length', 'mm')),
  fits('height', 'GPU height', size('gpu.heightMm', 'Card height', 'mm'),
    size('case.maxGpuHeightMm', 'Available height after cable allowance', 'mm')),
  fits('width', 'Adjacent expansion slots', size('gpu.slots', 'Card width', 'slots'),
    size('case.maxGpuSlots', 'Contiguous available slots', 'slots', true)),
];
const gpu = [
  ...gpuFit, present('slot', 'Available graphics slot', count('motherboard.freePcieX16Slots', 'Usable free PCIe x16 slots')),
  fits('lanes', 'Full advertised PCIe link width', count('gpu.pcieLanes', 'Card link width', false),
    count('slot.pcieLanes', 'Active lanes on selected slot')),
  power, fits('gpu-power', 'GPU minimum PSU', size('gpu.minPsuW', 'Minimum power supply', 'W'), psuPower),
  ...powerConnections('gpu'),
];
const psu = [
  ...psuFit, power, ...powerConnections('system'),
  fits('eps', 'CPU power connectors', count('system.connectorsEps8Pin', 'Required EPS 8-pin plugs'),
    count('psu.connectorsEps8Pin', 'Available EPS 8-pin plugs')),
  fits('sata-power', 'SATA power connectors', count('system.sataPower', 'Required SATA power plugs'),
    count('psu.sataPower', 'Available SATA power plugs')),
  eq('main-power', 'Mainboard power', text('system.mainPower', 'Required board power connector'),
    text('psu.mainPower', 'Supplied board power connector')),
];

const driveForm = text('storage.formFactor', 'Drive form factor');
const protocol = text('storage.protocol', 'Storage protocol', 'NVMe', 'SATA', 'SAS');
const m2 = (value: Value) => /^M\.2 (?:2230|2242|2260|2280|22110|25110)$/.test(String(value));
const bay = (value: Value) => ['2.5"', '3.5"'].includes(String(value));
const storage: Rule[] = [
  eq('interface', 'Selected port protocol', protocol,
    text('slot.protocol', 'Enabled protocol on selected port', 'NVMe', 'SATA', 'SAS')),
  eq('placement', 'Drive mounting and length', driveForm, text('slot.formFactor', 'Selected mounting position')),
  conditional(driveForm, m2, {
    id: 'key', label: 'M.2 key', inputs: [
      text('storage.m2Key', 'Drive key', 'B', 'M', 'B+M'), text('slot.m2Key', 'M.2 socket key', 'B', 'M'),
    ],
    evaluate: (drive, slot) => drive === slot || drive === 'B+M',
  }),
  conditional(driveForm, m2, present('m2-slot', 'M.2 slot availability',
    count('motherboard.freeM2Slots', 'Usable free M.2 slots after lane sharing'))),
  conditional(driveForm, bay, present('bay', 'Free bay', count('case.freeBays', 'Matching empty drive bays'))),
  conditional(driveForm, bay, present('port', 'Free storage port',
    count('slot.freePorts', 'Free ports of selected protocol'))),
  conditional(driveForm, bay, present('power-plug', 'Available drive power',
    count('available.drivePower', 'Free matching drive power plugs'))),
  {
    id: 'layout', label: 'Supported storage layout', inputs: [driveForm, protocol],
    evaluate: (form, bus) => (m2(form) && (bus === 'NVME' || bus === 'SATA')) ||
      (bay(form) && (bus === 'SATA' || bus === 'SAS')) ? true : undefined,
    note: 'Layout needs a separate controller, backplane or mounting review.',
  },
];
const coolerType = text('cooler.type', 'Cooler type', 'Air', 'AIO liquid', 'Passive', 'Low profile');
const coolerFit = [
  conditional(coolerType, v => v !== 'AIO LIQUID', fits('tower', 'Cooler height', size('cooler.heightMm', 'Cooler height', 'mm'),
    size('case.maxCoolerMm', 'Usable cooler clearance', 'mm'))),
  conditional(coolerType, v => v === 'AIO LIQUID', eq('radiator', 'Radiator mount', size('cooler.radiatorMm', 'Radiator size', 'mm'),
    size('case.radiatorMm', 'Free mount for this radiator size', 'mm'))),
];
const cooler = [
  eq('cooler-socket', 'Included cooler mounting hardware', text('cooler.socket', 'Included mounting socket'), cpuSocket),
  ...coolerFit,
];
const fan = [
  eq('fan-size', 'Case fan mount', size('fan.sizeMm', 'Fan size', 'mm'), size('case.fanSizeMm', 'Available fan mount', 'mm')),
  fits('fan-depth', 'Fan thickness', size('fan.thicknessMm', 'Fan thickness', 'mm'),
    size('case.maxFanThicknessMm', 'Available fan depth', 'mm')),
  eq('fan-power', 'Fan connector', text('fan.connector', 'Fan plug'), text('available.fanConnector', 'Accepted fan plug')),
  present('fan-header', 'Powered header', count('available.fanHeaders', 'Available rated fan headers')),
];

// Other components have useful exclusion checks, but those alone cannot
// establish compatibility (driver, wiring, device-specific support, etc.).
function partial(...checks: Rule[]): Rule[] {
  return [...checks, { id: 'manual', label: 'Additional device checks', inputs: [], evaluate: () => undefined,
    note: 'Confirm device-specific support, connections and installation requirements.' }];
}
function expansion(prefix: string) {
  const width = count(prefix + '.pcieLanes', 'Card link width', false);
  return partial(
    fits('lanes', 'Full advertised PCIe link width', width, count('slot.pcieLanes', 'Usable PCIe lanes in selected slot')),
    conditional(width, value => Number(value) > 0,
      present('free', 'Free expansion slot', count('slot.freeSlots', 'Free matching expansion slots'))),
  );
}
function requireFeature(path: string, label: string): Rule {
  return {
    id: path, label, inputs: [
      flag('required.' + path, label + ' required'), flag(path, label + ' present'),
    ],
    evaluate: (required, supplied) => !required || Boolean(supplied),
  };
}
function rack(prefix: string) {
  return fits('rack', 'Rack height', count(prefix + '.rackUnits', 'Height in rack units', false),
    count('rack.freeUnits', 'Contiguous free rack units'));
}
function usbPower(prefix: string) {
  return fits('usb-power', 'Required USB-C charging', size('system.requiredUsbPowerW', 'Required USB-C power', 'W'),
    size(prefix + '.usbcPowerW', 'Rated USB-C power', 'W', true));
}

export const rules: Record<string, Rule[]> = {
  cpu, motherboard: [...cpu, boardMount, ...boardPower], memory, gpu, psu, storage,
  case: [boardMount, ...gpuFit, ...psuFit, ...coolerFit], cpu_cooler: cooler, case_fan: fan,
  controller_card: expansion('controller_card'), networking: expansion('network'),
  sound_card: expansion('sound_card'), capture_card: expansion('capture_card'),
  server_parts: partial(rack('server_parts')),
  ups: partial(rack('ups'),
    fits('watts', 'Sustained output', size('load.watts', 'Required real power', 'W'), size('ups.watts', 'Rated output', 'W')),
    fits('va', 'Apparent power', size('load.va', 'Required apparent power', 'VA'), size('ups.va', 'Apparent power', 'VA'))),
  kvm: partial(
    fits('hosts', 'Host count', count('system.hosts', 'Computers to connect', false), count('kvm.hosts', 'Hosts supported')),
    fits('displays', 'Display count', count('system.displays', 'Displays to switch', false), count('kvm.displays', 'Display outputs'))),
  monitor: partial(eq('vesa', 'Mounting pattern', text('display.vesa', 'VESA pattern'), text('mount.vesa', 'Selected VESA pattern')),
    usbPower('display')),
  docking_station: partial(usbPower('docking_station')),
  thermal: partial(eq('pad', 'Pad thickness', size('thermal.thicknessMm', 'Thermal pad', 'mm'),
    size('system.padMm', 'Specified pad thickness', 'mm'))),
  optical_drive: partial(
    eq('port', 'Optical drive interface', text('optical_drive.interface', 'Drive connection'),
      text('slot.opticalInterface', 'Selected optical drive port', 'USB', 'SATA', 'IDE')),
    fits('height', 'Optical bay clearance', size('optical_drive.heightMm', 'Drive height', 'mm'),
      size('slot.maxOpticalMm', 'Bay height', 'mm'))),
  laptop_parts: partial(
    eq('panel', 'Panel connection', text('laptop_parts.panelInterface', 'Panel connection'),
      text('system.panelInterface', 'Required panel connection', 'eDP', 'LVDS')),
    eq('pins', 'Connector pin count', count('laptop_parts.pins', 'Connector pins', false),
      count('system.pins', 'Required pins', false))),
  cables_adapters: partial(
    fits('reach', 'Cable reach', size('system.cableM', 'Minimum cable length', 'm'),
      size('cables_adapters.lengthM', 'Cable length', 'm')),
    fits('rating', 'USB power rating', size('system.requiredUsbPowerW', 'Required USB-C power', 'W'),
      size('cables_adapters.pdWatts', 'Rated USB power', 'W'))),
  os_software: partial(
    eq('architecture', 'Selected binary architecture', text('os_software.architecture', 'Software architecture'),
      text('system.architecture', 'Required build architecture', 'x64', 'ARM64', 'x86')),
    fits('seats', 'Device count', count('system.devices', 'Devices to license', false),
      count('os_software.devices', 'Advertised device limit'))),
  keyboard: partial(requireFeature('peripheral.bluetooth', 'Bluetooth'),
    eq('layout', 'Key layout', text('peripheral.layout', 'Keyboard layout'), text('system.layout', 'Required key layout'))),
  mouse: partial(requireFeature('peripheral.bluetooth', 'Bluetooth'), requireFeature('peripheral.wireless', 'Wireless input')),
  headset: partial(requireFeature('headset.jack35', '3.5 mm plug'), requireFeature('headset.microphone', 'Headset microphone')),
  microphone: partial(requireFeature('microphone.usb', 'USB audio'), requireFeature('microphone.xlr', 'XLR audio')),
  webcam: partial(
    fits('width', 'Capture width', count('system.cameraWidth', 'Required width in pixels', false),
      count('webcam.width', 'Capture width', false)),
    fits('height', 'Capture height', count('system.cameraHeight', 'Required height in pixels', false),
      count('webcam.height', 'Capture height', false))),
  speakers: partial(requireFeature('speakers.optical', 'Optical input')),
  external_storage: partial(requireFeature('external_storage.usbc', 'USB-C interface'),
    requireFeature('external_storage.thunderbolt', 'Thunderbolt interface')),
  other: partial(fits('mass', 'Mount weight limit', size('other.weightG', 'Item weight', 'g'),
    size('mount.maxWeightG', 'Maximum mounted weight', 'g'))),
};

const prefixes: Record<string, string> = {
  cpu_cooler: 'cooler', case_fan: 'fan', networking: 'network', monitor: 'display',
  keyboard: 'peripheral', mouse: 'peripheral',
};
export function productField(category: string, field: string) {
  return field.startsWith((prefixes[category] ?? category) + '.');
}
