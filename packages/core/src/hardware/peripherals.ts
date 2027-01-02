import { accessoryParent } from './miscellaneous.js';
import type { HardwareSchema } from './schema.js';
import { KEY_SWITCHES, PANEL_TYPES } from '../taxonomy/hardware.js';

type Reader<T> = (text: string) => T | undefined;
type Aliases = readonly string[];

const decimal = (s: string) => Number(s.replace(',', '.'));

// A scalar cannot represent two advertised variants. Don't silently take
// whichever resolution, capacity, cable length, etc. happens to come first.
function single<T>(text: string, pattern: RegExp, convert: (match: RegExpMatchArray) => T | undefined): T | undefined {
  let result: T | undefined;
  for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags + 'g'))) {
    const value = convert(match);
    if (value === undefined || (result !== undefined && result !== value)) return;
    result = value;
  }
  return result;
}

function measure(label: string, unit: string, source: RegExp | Reader<number>, aliases: Aliases = []) {
  const read = (t: string) => {
    const n = typeof source === 'function' ? source(t) : single(t, source, m => decimal(m[1]!));
    return n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
  };
  return { kind: 'number', label, unit, read, aliases } as const;
}

function field(label: string, read: Reader<string>, aliases: Aliases = []) {
  return { kind: 'text', label, read, aliases } as const;
}

function choice(label: string, patterns: Record<string, RegExp>, aliases: Aliases = []) {
  const options = Object.keys(patterns);
  const read = (t: string) => {
    const found = options.filter(key => patterns[key]!.test(t));
    return found.length === 1 ? found[0] : undefined;
  };
  return { ...field(label, read, aliases), options };
}

function flag(label: string, pattern: RegExp, negative?: RegExp, aliases: Aliases = []) {
  const read = (t: string) => single(t, pattern, m => {
    const before = t.slice(Math.max(0, m.index! - 40), m.index).trimEnd();
    const end = m.index! + m[0].length;
    const after = t.slice(end, end + 40).trimStart();
    if (/\b(?:no|not|without|non|lacks|does not support|doesn't support)[ -]*$/i.test(before)
      || /^(?::\s*)?(?:not included|not supported|unsupported|none|no|false)\b/i.test(after)) return false;
    if (/\b(?:optional|requires?|sold separately)\s*$/i.test(before)
      || /^(?:\?|(?:is )?(?:optional|requires|sold separately)\b)/i.test(after)) return;
    return true;
  });
  return {
    kind: 'boolean', label, aliases,
    read: (t: string) => negative?.test(t) ? (pattern.test(t) ? undefined : false) : read(t),
  } as const;
}

const pcieLanes = measure('PCIe lane width', 'lanes', /\b(?:pcie|pci[- ]express)\s*(?:gen\s*)?(?:[1-7](?:\.0)?\s*)?[x×]\s*(1|2|4|8|16|32)\b/i, ['PCIe lanes']);
const pcieGen = measure('PCIe generation', '', /\b(?:pcie|pci[- ]express)\s*(?:gen\s*)?([1-7])(?:\.0)?(?!\.\d)(?=\s|[x×]|$)/i);
const rackUnits = measure('Rack height', 'U', /\b(\d{1,2})\s*U\b/i, ['Rack size']);
const ports = measure('Port count', '', /\b(\d{1,3})[- ]*ports?\b/i, ['Number of ports', 'Ports']);
const hdmi = flag('HDMI', /\bHDMI\b/i);
const displayPort = flag('DisplayPort', /\b(?:DisplayPort|DP)\b/i);
const pdWatts = measure('USB-C power delivery', 'W', t =>
  single(t, /\b(?:USB[- ]?C\s*)?(?:PD|power delivery|USB[- ]?C charging)\s*[:\-]?\s*(\d{1,3})\s*W\b|\b(\d{1,3})\s*W\s*(?:USB[- ]?C\s*)?(?:PD|power delivery|USB[- ]?C charging)\b/i,
    m => Number(m[1] ?? m[2])), ['PD wattage', 'USB-C power delivery', 'Power delivery']);
const bluetooth = flag('Bluetooth', /\bBluetooth\b/i);
const wirelessClaim = flag('Wireless', /\bwireless\b/i, /\bwired[- ]only\b/i, ['Wireless connectivity']);
const wireless = {
  ...wirelessClaim,
  read: (t: string) => {
    const claim = wirelessClaim.read(t);
    // Absence of Bluetooth does not rule out a proprietary wireless receiver.
    if (bluetooth.read(t) === true) return claim === false ? undefined : true;
    return claim;
  },
};
const pollingHz = measure('Polling rate', 'Hz', /\b(\d{2,5})\s*Hz\b/i, ['Polling frequency']);
const displays = measure('Display count', '', t => {
  if (/\bdual[- ](?:monitors?|displays?|screens?)\b/i.test(t)) return 2;
  if (/\btriple[- ](?:monitors?|displays?|screens?)\b/i.test(t)) return 3;
  return single(t, /\b(\d{1,2})[- ]*(?:monitors?|displays?|screens?)\b/i, m => Number(m[1]));
}, ['Number of monitors', 'Number of displays']);
const bitDepth = measure('Bit depth', 'bit', /\b(8|16|20|24|32)[ -]?bit\b/i, ['Audio bit depth']);
const sampleRate = measure('Sample rate', 'kHz', /\b(22[.,]05|32|44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384|768)\s*kHz\b/i, ['Sampling frequency']);
const audioChannels = field('Channels', t => t.match(/\b([257]\.[01])(?:[- ]?(?:ch(?:annels?)?|surround|audio|speakers?))\b/i)?.[1], ['Audio channels']);
const headphoneImpedance = measure('Impedance', 'Ω', /\b(\d{1,4})\s*(?:ohms?\b|Ω)/i);
function dimension(t: string, axis: 1 | 2) {
  const withoutMount = t.replace(/\bVESA(?:\s+mount)?[: ]+\d{2,3}\s*[x×]\s*\d{2,3}(?:\s*mm)?\b/gi, '');
  return single(withoutMount, /\b(\d{3,5})\s*[x×]\s*(\d{3,5})\b(?!\s*mm\b)/i, m => Number(m[axis]));
}
const videoWidth = measure('Pixel width', 'px', t => dimension(t, 1), ['Horizontal resolution']);
const videoHeight = measure('Pixel height', 'px', t => dimension(t, 2), ['Vertical resolution']);
const screenInches = measure('Screen size', 'in', /\b(\d{1,3}(?:[.,]\d+)?)\s*(?:["”″]|[- ]?in(?:ches|ch)?\b)/i, ['Screen size', 'Screen diagonal']);
const panel = {
  ...field('Panel technology', t => {
    const normalized = (s: string) => s.replace(/[- ]/g, '').toLowerCase();
    return single(t, /\b(qd[- ]?oled|oled|mini[- ]?led|nano[- ]?ips|fast[- ]?(?:ips|va)|ips|va|tn)\b/i,
      m => PANEL_TYPES.find(p => normalized(p) === normalized(m[1]!)));
  }, ['Panel type', 'Display technology']),
  options: PANEL_TYPES,
};
const rateGbps = measure('Link rate', 'Gb/s', /\b(\d{1,4}(?:[.,]\d+)?)\s*(?:[gG]b(?:ps|\/s)|[gG][bB][eE])\b/, ['Transfer rate']);
const chip = field('Controller chipset', t => t.match(/\b((?:Intel\s+)?[iX]\d{3}(?:-[a-z0-9]+)?|(?:Mellanox\s+)?ConnectX-?\d+(?:\s*DX)?|(?:Realtek\s+)?RTL\d{4}[a-z]*|(?:Broadcom\s+)?BCM\d{4,5}|(?:Intel\s+)?AX\d{3})\b/i)?.[1], ['Chipset']);
const storageBus = choice('Drive interface', {
  'SAS': /\bSAS(?:[- ]?[1234])?\b/i, 'SATA': /\bSATA\b/i, 'NVMe': /\bNVMe\b/i,
});
const raidMode = choice('Controller mode', {
  IT: /\bIT[- ](?:mode|flashed)\b/i, IR: /\bIR[- ](?:mode|flashed)\b/i,
  HBA: /\bHBA mode\b/i, RAID: /\bRAID mode\b/i,
}, ['Firmware mode']);
const sasRate = measure('SAS rate', 'Gb/s', t =>
  single(t, /\bSAS\s*(\d{1,2})\s*Gb(?:ps|\/s)\b|\b(\d{1,2})\s*Gb(?:ps|\/s)\s*SAS\b/i, m => Number(m[1] ?? m[2])));
function upsPower(pattern: RegExp): Reader<number> {
  return t => single(t, pattern, m => {
    const value = m[1]!;
    if (m[2]) return decimal(value) * 1000;
    return /^\d{1,3},\d{3}$/.test(value) ? Number(value.replace(',', '')) : decimal(value);
  });
}

// Keep direction/value pairs together for both "read 900 MB/s write 600 MB/s"
// and "900 MB/s read 600 MB/s write". A lower-case b denotes bits.
const dataRate = (direction: 'read' | 'write') => measure('Advertised ' + direction, 'MB/s', t => {
  const pairs = /\b(read|write)(?: speed)?[: ]+(\d{2,5})\s*MB\/s\b|\b(\d{2,5})\s*MB\/s\s+(read|write)\b/g;
  const values = new Set<number>();
  for (const m of t.replace(/read|write|speed/gi, s => s.toLowerCase()).matchAll(pairs)) {
    if ((m[1] ?? m[4]) === direction) values.add(Number(m[2] ?? m[3]));
  }
  return values.size === 1 ? values.values().next().value : undefined;
}, ['Sequential ' + direction + ' speed', direction + ' speed']);

export const peripherals = {
  monitor: {
    'display.direction': field('Documented signal direction', () => undefined),
    'display.altMode': { kind:'boolean', label:'DisplayPort Alternate Mode', read: () => undefined },
    'display.videoSupported': { kind:'boolean', label:'Video support', read: () => undefined },
    'display.sizeInches': screenInches,
    'display.width': videoWidth,
    'display.height': videoHeight,
    'display.aspect': field('Aspect ratio', t => t.match(/\b(32:9|21:9|16:10|16:9|4:3|5:4|3:2)\b/)?.[1]),
    'display.refreshHz': measure('Refresh rate', 'Hz', /\b(\d{2,4})\s*Hz\b/i, ['Refresh rate', 'Maximum refresh rate']),
    'display.panel': panel,
    'display.responseMs': measure('Response time', 'ms', /\b(\d{1,2}(?:[.,]\d+)?)\s*ms\b/i, ['Response time']),
    'display.curved': flag('Curved', /\bcurved\b/i, /\bflat(?:[- ]screen)?\b/i),
    'display.curvatureR': measure('Curvature radius', 'R', /\b(\d{3,4})R\b/i, ['Curvature']),
    'display.touchscreen': flag('Touchscreen', /\btouch[- ]?screen\b/i),
    'display.sync': field('Adaptive sync', t => single(t, /\b(?:g-?sync(?:\s+(?:ultimate|compatible))?|freesync(?:\s+premium(?:\s+pro)?)?|adaptive[- ]sync)\b/i, m => m[0]), ['Adaptive sync technology']),
    'display.hdr': field('HDR format', t => t.match(/\b(?:DisplayHDR(?:\s+True Black)?\s*\d{3,4}|HDR\s*\d{2,4}\+?|Dolby Vision)\b\+?/i)?.[0]),
    'display.brightnessNits': measure('Brightness', 'nits', /\b(\d{2,4})\s*(?:nits?\b|cd\/m[²2])/i, ['Brightness']),
    'display.vesa': field('VESA mount pattern', t => t.match(/\bVESA(?:\s+mount)?[: ]+(\d{2,3}\s*[x×]\s*\d{2,3})(?:\s*mm)?\b/i)?.[1]?.replace(/\s*[x×]\s*/i, 'x'), ['VESA mounting pattern']),
    'display.heightAdjustable': flag('Adjustable height', /\b(?:height[- ]adjustable|adjustable[- ]height)\b/i),
    'display.pivot': flag('Pivot', /\bpivot\b/i),
    'display.hdmi': hdmi,
    'display.displayPort': displayPort,
    'display.usbcPowerW': pdWatts,
  },
  networking: {
    'network.class': choice('Device class', {
      nic: /\b(?:NIC|ethernet (?:adapter|card)|network card)\b/i,
      switch: /\b(?:(?:managed|unmanaged|ethernet|network|ports?)\s+switch|switch\s+\d+[- ]*ports?)\b/i,
      router: /\brouter\b/i, 'access point': /\baccess point\b/i,
      'wifi adapter': /\bwi-?fi\s*(?:[4567]E?\s*)?(?:card|adapter)\b/i,
      transceiver: /\btransceiver\b/i,
    }, ['Network device type']),
    'network.speed': field('Ethernet speed', t => single(t, /\b(\d{1,3}(?:[.,]\d)?)\s*[Gg][bB][eE]\b/, m => decimal(m[1]!) + 'GBE'), ['Ethernet speed']),
    'network.ports': ports,
    'network.chipset': chip,
    'network.interface': choice('Network connector', {
      'RJ45': /\bRJ-?45\b/i, 'SFP+': /\bSFP\+/i, 'SFP28': /\bSFP28\b/i, 'QSFP+': /\bQSFP\+/i, 'QSFP28': /\bQSFP28\b/i,
    }, ['Network connector']),
    'network.wifi': field('Wi-Fi generation', t => t.match(/\bWi-?Fi\s*(4|5|6E?|7)\b/i)?.[1]?.toUpperCase(), ['Wi-Fi generation']),
    'network.poe': flag('Power over Ethernet', /\b(?:PoE|Power over Ethernet)\b/i),
    'network.managed': flag('Managed', /\bmanaged\b/i, /\bunmanaged\b/i),
    'network.pcieLanes': pcieLanes,
    'network.pcieGen': pcieGen,
    'network.bluetooth': bluetooth,
  },
  sound_card: {
    'sound_card.channels': audioChannels,
    'sound_card.bitDepth': bitDepth,
    'sound_card.sampleRateKHz': sampleRate,
    'sound_card.snrDb': measure('Signal-to-noise ratio', 'dB', t =>
      single(t, /\b(?:SNR|signal[- ]to[- ]noise ratio)[: ]+(\d{2,3})\s*dB\b|\b(\d{2,3})\s*dB\s*SNR\b/i, m => Number(m[1] ?? m[2])), ['SNR']),
    'sound_card.optical': flag('Optical audio', /\b(?:toslink|optical audio)\b/i),
    'sound_card.usb': flag('USB', /\bUSB\b/i),
    'sound_card.pcieLanes': pcieLanes,
  },
  capture_card: {
    // Never treat a passthrough format as a recording capability.
    'capture_card.captureMode': field('Capture format', t => single(t, /\b(?:capture|record)(?:s|ing)?(?:\s+at)?[: ]+((?:[48]K|(?:720|1080|1440|2160)p)(?:\s*@?\s*\d{2,3}(?:\s*(?:Hz|fps))?)?)\b(?!\s*pass[- ]?through)/i, m => m[1]), ['Recording resolution']),
    'capture_card.passthrough': flag('Video passthrough', /\bpass[- ]?through\b/i),
    'capture_card.hdmi': hdmi,
    'capture_card.sdi': flag('SDI', /\bSDI\b/i),
    'capture_card.usb': flag('USB', /\bUSB\b/i),
    'capture_card.pcieLanes': pcieLanes,
    'capture_card.inputs': measure('Input count', '', /\b(\d{1,2})[- ]*(?:HDMI |SDI )?inputs?\b/i, ['Number of inputs']),
  },
  optical_drive: {
    'optical_drive.readMedia': field('Read medium', () => undefined),
    'optical_drive.writeMedia': field('Write medium', () => undefined),
    'optical_drive.powerW': measure('Stated drive load', 'W', () => undefined),
    'optical_drive.format': choice('Disc format', {
      'Blu-ray': /\b(?:blu[- ]?ray|BD[- ](?:ROM|R|RE))\b/i,
      DVD: /\bDVD(?:[-+±]?RW)?\b/i, CD: /\bCD(?:[-+]?RW)?\b/i,
    }, ['Disc format']),
    'optical_drive.writer': flag('Writer', /\b(?:writer|burner|DVD[-+±]?RW|CD[-+]?RW|BD-RE)\b/i, /\bread[- ]only\b/i),
    'optical_drive.interface': choice('Connection', { USB: /\bUSB\b/i, SATA: /\bSATA\b/i, IDE: /\b(?:IDE|PATA)\b/i }),
    'optical_drive.external': flag('External', /\bexternal\b/i, /\binternal\b/i),
    'optical_drive.load': choice('Loading mechanism', { Slot: /\bslot[- ]load(?:ing)?\b/i, Tray: /\btray[- ]load(?:ing)?\b/i }),
    'optical_drive.heightMm': measure('Drive height', 'mm', /\b(9\.5|12\.7)\s*mm\b/i),
  },
  controller_card: {
    'controller_card.type': choice('Card type', {
      HBA: /\bHBA\b/i, RAID: /\bRAID (?:controller|card)\b/i,
      'USB expansion': /\bUSB(?:\s*[23](?:\.\d)?)?\s+expansion\b/i,
    }),
    'controller_card.mode': raidMode,
    'controller_card.ports': ports,
    'controller_card.pcieGen': pcieGen,
    'controller_card.pcieLanes': pcieLanes,
    'controller_card.driveInterface': storageBus,
    'controller_card.sasRateGbps': sasRate,
    'controller_card.sasGen': measure('SAS generation', '', /\bSAS[- ]([1-4])\b(?!\s*Gb)/i),
    'controller_card.connector': field('Cable connector', t => t.match(/\bSFF[- ]?\d{4}\b/i)?.[0]?.toUpperCase(), ['Internal connector']),
    'controller_card.lowProfile': flag('Low profile', /\blow[- ]profile\b/i),
    'controller_card.chipset': chip,
  },
  laptop_parts: {
    'laptop_parts.type': choice('Part type', {
      Screen: /\b(?:screen|LCD panel|display assembly)\b/i, Battery: /\bbattery\b/i,
      Keyboard: /\bkeyboard\b/i, Palmrest: /\bpalm[- ]?rest\b/i, Motherboard: /\b(?:motherboard|mainboard)\b/i,
      Hinge: /\bhinges?\b/i, Fan: /\bfan\b/i, Charger: /\b(?:charger|AC adapter)\b/i,
    }, ['Part type']),
    // This is the seller's model claim, not a verified fitment record.
    'laptop_parts.claimedModel': field('Seller-listed model', t => t.match(/\b(?:compatible with|fits|for)\s+((?:(?:Dell|Lenovo|HP|Apple|Acer|ASUS)\s+)?(?:ThinkPad|Latitude|Inspiron|EliteBook|ProBook|XPS|MacBook|Aspire|ZenBook)\s+[A-Z]?\d{2,5}[A-Z]?(?:\s+\d{4})?(?:\s+G(?:en\s*)?\d+)?)\b/i)?.[1], ['Compatible model']),
    'laptop_parts.batteryWh': measure('Battery capacity', 'Wh', /\b(\d{1,3}(?:[.,]\d+)?)\s*Wh\b/i, ['Battery energy']),
    'laptop_parts.batteryMah': measure('Charge capacity', 'mAh', /\b(\d{3,5})\s*mAh\b/i),
    'laptop_parts.voltage': measure('Voltage', 'V', /\b(\d{1,3}(?:[.,]\d+)?)\s*V\b/i, ['Rated voltage']),
    'laptop_parts.watts': measure('Wattage', 'W', /\b(\d{1,3})\s*W\b/i, ['Power rating']),
    'laptop_parts.pins': measure('Connector pins', '', /\b(\d{1,3})[- ]?pins?\b/i, ['Pin count']),
    'laptop_parts.panel': panel,
    'laptop_parts.sizeInches': screenInches,
    'laptop_parts.width': videoWidth,
    'laptop_parts.height': videoHeight,
    'laptop_parts.panelInterface': choice('Panel connector', { eDP: /\beDP\b/i, LVDS: /\bLVDS\b/i }),
  },
  server_parts: {
    'server_parts.type': choice('Part type', {
      Backplane: /\bbackplane\b/i, 'Rail kit': /\brail kit\b/i, 'Rack ears': /\brack ears\b/i,
      'Power supply': /\b(?:PSU|power supply)\b/i, Transceiver: /\btransceiver\b/i,
      Riser: /\briser\b/i, 'Drive tray': /\bdrive (?:caddy|tray)\b/i,
    }, ['Part type']),
    'server_parts.rackUnits': rackUnits,
    'server_parts.bays': measure('Drive bays', '', /\b(\d{1,3})[- ]*(?:drive )?bays?\b/i, ['Number of bays']),
    'server_parts.redundant': flag('Redundant', /\bredundant\b/i),
    'server_parts.hotSwap': flag('Hot swap', /\bhot[- ]?swap(?:pable)?\b/i),
    'server_parts.watts': measure('Wattage', 'W', /\b(\d{2,4})\s*W\b/i),
    'server_parts.driveInterface': storageBus,
    'server_parts.sasRateGbps': sasRate,
    'server_parts.rateGbps': rateGbps,
    'server_parts.module': choice('Transceiver format', { 'SFP+': /\bSFP\+/i, SFP28: /\bSFP28\b/i, 'QSFP+': /\bQSFP\+/i, QSFP28: /\bQSFP28\b/i }),
  },
  thermal: {
    'thermal.type': choice('Interface material', {
      Paste: /\bthermal (?:paste|grease|compound)\b/i, Pad: /\bthermal pads?\b/i,
      'Liquid metal': /\bliquid metal\b/i, 'Phase change': /\bphase[- ]change\b/i,
    }),
    'thermal.conductivity': measure('Thermal conductivity', 'W/m·K', /\b(\d{1,3}(?:[.,]\d+)?)\s*W\s*\/\s*\(?m[\s·.*-]*K\b/i, ['Thermal conductivity']),
    'thermal.weightG': measure('Weight', 'g', /\b(\d{1,3}(?:[.,]\d+)?)\s*g(?:rams?)?\b/i, ['Net weight']),
    'thermal.thicknessMm': measure('Pad thickness', 'mm', t => single(t,
      /\b(?:thickness|thick)[: ]+(\d{1,2}(?:[.,]\d+)?)\s*mm\b|\b(\d{1,2}(?:[.,]\d+)?)\s*mm\s+(?:thick|thermal pads?)\b/i, m => decimal((m[1] ?? m[2])!)), ['Thickness']),
    'thermal.electricallyConductive': flag('Electrically conductive', /\belectrically conductive\b/i, /\belectrically non[- ]?conductive\b/i),
  },
  ups: {
    'ups.va': measure('Apparent power', 'VA', upsPower(/\b(\d{1,5}(?:[.,]\d{1,3})?)\s*(k?)VA\b/i), ['VA rating', 'Apparent power']),
    'ups.watts': measure('Real power', 'W', upsPower(/\b(\d{1,5}(?:[.,]\d{1,3})?)\s*(k?)W\b/i), ['Wattage', 'Output power']),
    'ups.topology': choice('Topology', {
      'Line interactive': /\bline[- ]interactive\b/i, 'Double conversion': /\bdouble[- ]conversion\b/i,
      Standby: /\b(?:standby|off[- ]?line)\b/i,
    }, ['UPS topology']),
    'ups.waveform': choice('Output waveform', {
      'Pure sine': /\b(?:pure|true) sine(?:wave| wave)?\b/i,
      'Simulated sine': /\b(?:simulated|modified) sine(?:wave| wave)?\b/i,
    }),
    'ups.outlets': measure('Outlets', '', /\b(\d{1,2})[- ]*outlets?\b/i, ['Number of outlets']),
    'ups.rackUnits': rackUnits,
    'ups.battery': choice('Battery technology', { 'Li-ion': /\b(?:Li|Lithium)[- ]ion\b/i, 'Lead acid': /\b(?:lead[- ]acid|VRLA)\b/i, LiFePO4: /\bLiFePO4\b/i }),
  },
  cables_adapters: {
    'cables_adapters.direction': field('Documented signal direction', () => undefined),
    'cables_adapters.altMode': { kind:'boolean', label:'DisplayPort Alternate Mode', read: () => undefined },
    'cables_adapters.videoSupported': { kind:'boolean', label:'Video support', read: () => undefined },
    'cables_adapters.type': choice('Type', { Cable: /\bcable\b/i, Adapter: /\badapt[oe]r\b/i, Riser: /\briser\b/i, 'Extension': /\bextension\b/i }),
    'cables_adapters.lengthM': measure('Length', 'm', t => single(t, /\b(\d{1,4}(?:[.,]\d+)?)\s*(mm|cm|m|met(?:res?|ers?)|ft|feet)\b/i, m => {
      const scale = ({ mm: 0.001, cm: 0.01, ft: 0.3048, feet: 0.3048 } as Record<string, number>)[m[2]!.toLowerCase()] ?? 1;
      return Number((decimal(m[1]!) * scale).toFixed(6));
    }), ['Cable length']),
    'cables_adapters.hdmi': hdmi,
    'cables_adapters.displayPort': displayPort,
    'cables_adapters.usbc': flag('USB-C', /\bUSB[- ]?(?:type[- ]?)?C\b/i),
    'cables_adapters.rateGbps': rateGbps,
    'cables_adapters.pcieLanes': pcieLanes,
    'cables_adapters.pcieGen': pcieGen,
    'cables_adapters.pdWatts': pdWatts,
    'cables_adapters.active': flag('Active', /\bactive\b/i, /\bpassive\b/i),
    'cables_adapters.bidirectional': flag('Bidirectional', /\bbi[- ]?directional\b/i, /\b(?:uni[- ]?directional|one[- ]way)\b/i),
  },
  os_software: {
    'os_software.product': choice('Software', {
      'Windows 11': /\bWindows\s*11\b/i, 'Windows 10': /\bWindows\s*10\b/i,
      'Windows Server': /\bWindows Server\b/i, 'Microsoft 365': /\bMicrosoft 365\b/i,
      'Office': /\bOffice\b/i,
    }, ['Software title']),
    'os_software.edition': choice('Edition', {
      Home: /\bHome\b/i, Pro: /\bPro(?:fessional)?\b/i, Education: /\bEducation\b/i, Enterprise: /\bEnterprise\b/i,
    }),
    'os_software.license': choice('Advertised license type', {
      OEM: /\bOEM\b/i, Retail: /\bRetail\b/i, Volume: /\bVolume licen[cs]e\b/i, Subscription: /\bsubscription\b/i,
    }, ['License type']),
    'os_software.devices': measure('Licensed devices', '', /\b(\d{1,4})[- ]*(?:devices?|PCs?)\b/i, ['Number of devices']),
    'os_software.seats': measure('Licensed seats', '', /\b(\d{1,4})[- ]*seats?\b/i, ['Seats']),
    'os_software.platform': choice('Platform', {
      Windows: /\bWindows\b/i, macOS: /\bmacOS\b/i, Linux: /\bLinux\b/i, Android: /\bAndroid\b/i,
    }),
    'os_software.medium': choice('Package medium', {
      Download: /\b(?:digital download|download only)\b/i, DVD: /\bDVD\b/i, USB: /\bUSB (?:stick|drive|media)\b/i,
      'Key only': /\bkey only\b/i,
    }, ['Distribution medium']),
    'os_software.termMonths': measure('Advertised term', 'months', t => single(t,
      /\b(\d{1,3})[- ]*(months?|years?)\b(?!\s+warranty)/i, m => Number(m[1]) * (/year/i.test(m[2]!) ? 12 : 1)),
      ['Subscription months']),
    'os_software.architecture': choice('Architecture', { x64: /\bx64\b/i, ARM64: /\bARM64\b/i, x86: /\bx86\b(?!-64)/i }),
  },
  keyboard: {
    'peripheral.switchType': {
      ...field('Switch', t => {
        const names = KEY_SWITCHES.filter(name => t.toLowerCase().includes(name.toLowerCase()));
        if (/\bhall[- ]effect\b/i.test(t) && !names.length) return 'Hall effect / magnetic';
        return names.length === 1 ? names[0] : undefined;
      }, ['Switch type', 'Key switches']),
      options: KEY_SWITCHES,
    },
    'peripheral.layout': choice('Layout', { ANSI: /\bANSI\b/i, ISO: /\bISO\b/i, JIS: /\bJIS\b/i }),
    'peripheral.size': choice('Keyboard size', {
      'Full size': /\b(?:full[- ]size|100%)(?!\w)/i, TKL: /\b(?:TKL|tenkeyless)\b/i,
      '96% / 1800': /\b(?:96%|1800 layout)(?!\w)/i, '75%': /\b75%(?!\w)/,
      '65%': /\b65%(?!\w)/, '60%': /\b60%(?!\w)/, '40%': /\b40%(?!\w)/,
      'Split / ergo': /\b(?:split|ergonomic) keyboard\b/i, Numpad: /\b(?:numpad|number pad)\b/i,
    }, ['Keyboard size', 'Form factor']),
    'peripheral.keys': measure('Key count', '', /\b(\d{2,3})[- ]?keys?\b/i, ['Number of keys']),
    'peripheral.hotswap': flag('Hot-swappable', /\bhot[- ]?swap(?:pable)?\b/i, /\bsoldered switches\b/i),
    'peripheral.wireless': wireless,
    'peripheral.bluetooth': bluetooth,
    'peripheral.pollingHz': pollingHz,
    'peripheral.rgb': flag('RGB lighting', /\bRGB\b/i),
  },
  mouse: {
    'peripheral.dpi': measure('Sensitivity', 'DPI', t =>
      single(t, /\b(\d{1,3},\d{3}|\d{3,6})\s*DPI\b/i, m => Number(m[1]!.replace(',', ''))), ['DPI', 'Maximum DPI']),
    'peripheral.sensor': field('Sensor', t => t.match(/\b(?:HERO\s*\d{1,2}K|(?:PixArt\s*)?PA[WM]\s*\d{4}|Focus Pro\s*\d{1,2}K)\b/i)?.[0], ['Sensor model']),
    'peripheral.weightG': measure('Mouse weight', 'g', /\b(\d{1,3}(?:[.,]\d+)?)\s*g(?:rams?)?\b/i, ['Weight']),
    'peripheral.buttons': measure('Button count', '', /\b(\d{1,2})[- ](?:programmable )?buttons?\b/i, ['Number of buttons']),
    'peripheral.handedness': choice('Handedness', { Left: /\bleft[- ]handed\b/i, Right: /\bright[- ]handed\b/i, Ambidextrous: /\bambidextrous\b/i }),
    'peripheral.pollingHz': pollingHz,
    'peripheral.wireless': wireless,
    'peripheral.bluetooth': bluetooth,
  },
  headset: {
    'headset.driverMm': measure('Driver size', 'mm', /\b(\d{1,2}(?:[.,]\d+)?)\s*mm\s+(?:dynamic )?drivers?\b/i, ['Driver size']),
    'headset.impedance': headphoneImpedance,
    'headset.anc': flag('Active noise cancellation', /\b(?:ANC|active noise cancell?ation)\b/i),
    'headset.microphone': flag('Microphone', /\b(?:mic|microphone)\b/i),
    'headset.design': choice('Design', {
      'Over ear': /\bover[- ]ear\b/i, 'On ear': /\bon[- ]ear\b/i, 'In ear': /\bin[- ]ear\b/i,
    }),
    'headset.jack35': flag('3.5 mm jack', /\b3\.5\s*mm\b/i),
    'peripheral.wireless': wireless,
    'peripheral.bluetooth': bluetooth,
  },
  microphone: {
    'microphone.transducer': choice('Transducer', { Condenser: /\bcondenser\b/i, Dynamic: /\bdynamic\b/i, Ribbon: /\bribbon\b/i }),
    'microphone.pattern': choice('Polar pattern', {
      Cardioid: /\bcardioid\b/i, Supercardioid: /\bsupercardioid\b/i, Hypercardioid: /\bhypercardioid\b/i,
      Omnidirectional: /\bomni(?:directional)?\b/i, Bidirectional: /\b(?:bidirectional|figure[- ]8)\b/i,
    }, ['Polar pattern']),
    'microphone.xlr': flag('XLR', /\bXLR\b/i),
    'microphone.usb': flag('USB', /\bUSB\b/i),
    'microphone.sampleRateKHz': sampleRate,
    'microphone.bitDepth': bitDepth,
    'peripheral.wireless': wireless,
  },
  webcam: {
    'webcam.width': videoWidth,
    'webcam.height': videoHeight,
    'webcam.videoMode': field('Advertised mode', t => single(t, /\b(?:[48]K|(?:720|1080|1440|2160)p)(?:\d{2,3})?\b/i, m => m[0])),
    'webcam.fps': measure('Frame rate', 'fps', /\b(\d{1,3})\s*fps\b/i, ['Frame rate']),
    'webcam.fov': measure('Field of view', '°', t => single(t,
      /\b(?:FOV|field of view)[: ]+(\d{2,3})\s*(?:°|degrees?\b)|\b(\d{2,3})\s*(?:°|degrees?)\s*(?:FOV|field of view)\b/i, m => Number(m[1] ?? m[2])), ['Field of view']),
    'webcam.autofocus': flag('Autofocus', /\bauto[- ]?focus\b/i, /\bfixed[- ]focus\b/i),
    'webcam.microphone': flag('Microphone', /\b(?:mic|microphone)s?\b/i),
    'webcam.privacyShutter': flag('Privacy shutter', /\bprivacy (?:shutter|cover)\b/i),
  },
  speakers: {
    'speakers.channels': audioChannels,
    'speakers.rmsW': measure('RMS power', 'W', t =>
      single(t, /\b(\d{1,4}(?:[.,]\d+)?)\s*W\s*RMS\b|\bRMS[: ]+(\d{1,4}(?:[.,]\d+)?)\s*W\b/i, m => decimal((m[1] ?? m[2])!)), ['RMS output power']),
    'speakers.impedance': headphoneImpedance,
    'speakers.subwoofer': flag('Subwoofer', /\bsubwoofer\b/i),
    'speakers.optical': flag('Optical audio', /\b(?:toslink|optical audio)\b/i),
    'peripheral.bluetooth': bluetooth,
  },
  external_storage: {
    'external_storage.bridge': field('External bridge', () => undefined),
    'external_storage.internalProtocol': field('Internal drive protocol', () => undefined),
    'external_storage.bay': field('Bay size', () => undefined),
    'external_storage.enclosureOnly': { kind: 'boolean', label: 'Empty enclosure', read: () => undefined },
    'external_storage.powerW': measure('Stated enclosure load', 'W', () => undefined),
    'external_storage.type': choice('Device type', {
      SSD: /\bSSD\b(?!\s*enclosure)/i, HDD: /\b(?:HDD|hard drive)\b(?!\s*enclosure)/i,
      Flash: /\b(?:USB flash|thumb drive)\b/i, Enclosure: /\benclosure\b/i,
      'Memory card': /\b(?:microSD(?:XC|HC)?|SDXC|SDHC)\b/i,
    }),
    'storage.capacityGB': measure('Capacity', 'GB', t => {
      if (/\b(?:enclosure|card reader|drive dock|diskless)\b/i.test(t)) return;
      if (/\b(?:supports?|up to)\s+(?:a\s+)?\d+(?:[.,]\d+)?\s*(?:TB|GB)\b(?!\/s)/i.test(t)) return;
      return single(t, /\b(\d{1,5}(?:[.,]\d+)?)\s*(GB|TB)\b(?!\s*(?:\/s|per second))/i,
        m => decimal(m[1]!) * (m[2]!.toUpperCase() === 'TB' ? 1000 : 1));
    }, ['Storage capacity', 'Drive capacity']),
    'storage.readMBs': dataRate('read'),
    'storage.writeMBs': dataRate('write'),
    'external_storage.usbc': flag('USB-C', /\bUSB[- ]?(?:type[- ]?)?C\b/i),
    'external_storage.usbVersion': field('USB version', t => t.match(/\bUSB\s*(2\.0|3\.[012](?:\s+Gen\s*[12](?:x2)?)?|4)\b/i)?.[1]),
    'external_storage.thunderbolt': flag('Thunderbolt', /\bThunderbolt\b/i),
    'external_storage.rateGbps': rateGbps,
    'external_storage.ruggedRating': field('IP rating', t => t.match(/\bIP[0-6X][0-9X]\b/i)?.[0]?.toUpperCase()),
  },
  docking_station: {
    'docking_station.direction': field('Documented signal direction', () => undefined),
    'docking_station.altMode': { kind:'boolean', label:'DisplayPort Alternate Mode', read: () => undefined },
    'docking_station.videoSupported': { kind:'boolean', label:'Video support', read: () => undefined },
    'docking_station.hdmi': hdmi,
    'docking_station.displayPort': displayPort,
    'docking_station.displays': displays,
    'docking_station.usbcPowerW': pdWatts,
    'docking_station.thunderboltGen': measure('Thunderbolt generation', '', /\bThunderbolt\s*([345])\b/i, ['Thunderbolt version']),
    'docking_station.usbc': flag('USB-C', /\bUSB[- ]?(?:type[- ]?)?C\b/i),
    'docking_station.ethernet': flag('Ethernet', /\b(?:Ethernet|RJ-?45)\b/i),
    'docking_station.sdReader': flag('SD reader', /\b(?:micro)?SD (?:card )?reader\b/i),
    'docking_station.displayLink': flag('DisplayLink', /\bDisplayLink\b/i),
  },
  kvm: {
    'kvm.direction': field('Documented signal direction', () => undefined),
    'kvm.altMode': { kind:'boolean', label:'DisplayPort Alternate Mode', read: () => undefined },
    'kvm.videoSupported': { kind:'boolean', label:'Video support', read: () => undefined },
    'kvm.hosts': measure('Host computers', '', /\b(\d{1,2})[- ]*(?:PCs?|computers?|hosts?)\b/i, ['Computer connections', 'Number of computers']),
    'kvm.displays': displays,
    'kvm.hdmi': hdmi,
    'kvm.displayPort': displayPort,
    'kvm.edid': flag('EDID emulation', /\bEDID (?:emulator|emulation)\b/i),
    'kvm.hotkey': flag('Hotkey switching', /\bhot[- ]?keys?\b/i),
    'kvm.ports': ports,
    'kvm.usbVersion': field('USB version', t => t.match(/\bUSB\s*(2\.0|3\.[012]|4)\b/i)?.[1]),
  },
  other: {
    'other.parentModel': field('Advertised accessory parent', accessoryParent, ['Compatible model']),
    'other.includedCount': measure('Included items', '', /\bincludes?\s+(\d{1,3})\s+(?:pieces|units|items|brackets|fans)\b/i, ['Included items']),
    'other.type': choice('Accessory type', {
      Controller: /\b(?:gamepad|game controller)\b/i, 'Mouse pad': /\bmouse\s*(?:pad|mat)\b/i,
      'Monitor arm': /\bmonitor arm\b/i, 'Laptop stand': /\blaptop stand\b/i, 'Card reader': /\bcard reader\b/i,
    }, ['Accessory type']),
    'other.packCount': measure('Pack size', '', t => single(t, /\b(\d{1,3})[- ]pack\b|\bpack of (\d{1,3})\b/i, m => Number(m[1] ?? m[2])), ['Pack count']),
    'other.color': choice('Color', {
      Black: /\bblack\b/i, White: /\bwhite\b/i, Silver: /\bsilver\b/i,
      Red: /\bred\b/i, Blue: /\bblue\b/i, Gray: /\bgr[ae]y\b/i,
    }, ['Colour']),
    'other.weightG': measure('Weight', 'g', /\b(\d{1,4}(?:[.,]\d+)?)\s*g(?:rams?)?\b/i, ['Net weight']),
    'other.warrantyYears': measure('Warranty duration', 'years', /\b(\d{1,2})[- ]year\s+(?:limited\s+)?warranty\b/i, ['Warranty years']),
  },
} as const satisfies HardwareSchema;
