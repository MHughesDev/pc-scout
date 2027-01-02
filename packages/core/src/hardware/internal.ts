import type { HardwareSchema } from './schema.js';
import {
  MEMORY_TYPES, MEMORY_FORM_FACTORS, MB_FORM_FACTORS, STORAGE_MEDIA,
  PSU_EFFICIENCY, PSU_FORM_FACTORS, PSU_MODULARITY,
} from '../taxonomy/hardware.js';

// Readers only report advertised attributes. A model match isn't evidence of its
// socket, clocks, capacity, connectors, or any other specifications.
type Read<T> = (text: string) => T | undefined;
type Aliases = readonly string[];

function numberField(label: string, unit: string, read: Read<number>, aliases: Aliases = [], min = 0, max = 1_000_000) {
  return { label, kind: 'number' as const, unit, read, aliases, min, max };
}
function count(label: string, read: Read<number>, aliases: Aliases = [], min = 0, max = 128) {
  return numberField(label, '', read, aliases, min, max);
}
function choice(label: string, read: Read<string>, options?: readonly string[], aliases: Aliases = []) {
  return { label, kind: 'text' as const, read, options, aliases };
}
function flag(label: string, read: Read<boolean>, aliases: Aliases = []) {
  return { label, kind: 'boolean' as const, read, aliases };
}

// Scalar fields cannot represent a range or multiple variants. Collapse only
// repeated identical evidence. This also keeps alternatives out of comparisons.
function single<T>(items: Iterable<T | undefined>): T | undefined {
  const values = new Set(items);
  values.delete(undefined);
  if (values.size !== 1) return undefined;
  return values.values().next().value;
}
function capture(pattern: RegExp, map: (s: string) => string = s => s): Read<string> {
  const re = new RegExp(pattern.source, 'gi');
  return text => single([...text.matchAll(re)].map(m => map(m[1]!)));
}
function numeric(pattern: RegExp): Read<number> {
  const read = capture(pattern, value => value.replace(',', '.'));
  return text => {
    const value = read(text);
    return value !== undefined && Number.isFinite(Number(value)) ? Number(value) : undefined;
  };
}
function presence(pattern: RegExp): Read<boolean> {
  const negative = new RegExp(String.raw`(?:\b(?:non|no|not|without|lacks?|disabled)[ -]*)(?:` + pattern.source +
    ')|(?:' + pattern.source + String.raw`)\s*(?::\s*)?(?:not supported|disabled|absent|none|no)\b`, 'i');
  return text => negative.test(text) ? false : pattern.test(text) ? true : undefined;
}

const compact = (s: string) => s.toUpperCase().replace(/[\s-]/g, '');
const uppercase = (s: string) => s.toUpperCase();
const socket = capture(/\b(AM[2345]\+?|LGA[\s-]?\d{3,4}(?:-[23])?|s?TRX?[45]|sWRX8|SP[356]|FM[12]\+?)(?![a-z0-9])/i,
  s => s.toUpperCase().replace(/^LGA[\s-]?/, 'LGA').replace(/^S(TR|WR)/, 's$1'));
const memoryType = capture(/\b(LPDDR[45]X?|DDR[2345]?)\b/i, uppercase);
const formFactors = MEMORY_FORM_FACTORS;
const specificMemoryForm = capture(/\b(C?SO[\s-]?DIMM|C?U[\s-]?DIMM|L?R[\s-]?DIMM|MRDIMM|(?:LP)?CAMM2)\b/i, compact);
const memoryForm: Read<string> = t => specificMemoryForm(t) ??
  (/\bDIMMs?\b/i.test(t) && !/\b(?:[A-Z]+-?)DIMM\b/i.test(t) ? 'DIMM' : undefined);
const xmp = presence(/\bXMP\b/i);
const expo = presence(/\bEXPO\b/i);
const profiles = ['XMP', 'EXPO', 'XMP + EXPO', 'JEDEC'];
const memoryProfile: Read<string> = t => xmp(t) ? expo(t) ? 'XMP + EXPO' : 'XMP'
  : expo(t) ? 'EXPO' : presence(/\bJEDEC\b/i)(t) ? 'JEDEC' : undefined;
const ranks = ['1R', '2R', '4R', '8R'];
const rankName: Record<string, string> = { single: '1R', dual: '2R', quad: '4R', octal: '8R' };
const memoryRank = capture(/\b([1248]R(?=\s*[x×]\s*(?:4|8|16)\b|\b)|(?:single|dual|quad|octal)(?=[ -]rank(?:ed)?\b))/i,
  s => rankName[s.toLowerCase()] ?? uppercase(s));
const onDie = /\b(?:on[- ]?die\s+ECC|ODECC|ECC\s*\(on[- ]?die\))/gi;
const ecc: Read<boolean> = text => {
  // On-die error correction is not a claim of system-level ECC.
  const rest = text.replace(onDie, '');
  const yes = /\bECC\b/i;
  const no = /\b(?:(?:non|no|without|not)[ -]?ECC|ECC(?:\s+support)?\s*(?::\s*)?(?:disabled|unsupported|not supported|no))\b/gi;
  if (no.test(rest)) return yes.test(rest.replace(no, '')) ? undefined : false;
  return yes.test(rest) ? true : undefined;
};
const registered: Read<boolean> = t => single([
  /\b(?:registered|reg\.?\s+ECC|L?R[ -]?DIMM)\b/i.test(t.replace(/\bnon[ -]?registered\b/gi, '')) ? true : undefined,
  /\b(?:unbuffered|unregistered|non[ -]?registered|U[ -]?DIMM)\b/i.test(t) ? false : undefined,
]);
const rgb = presence(/\b(?:A-?)?RGB\b/i);
const noise = numeric(/\b(\d{1,2}(?:[.,]\d+)?)\s*dB\s*\(?A\b/i);
const height = numeric(/\bheight\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*mm\b/i);
const length = numeric(/\blength\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*mm\b/i);
const pcieGen = numeric(/\bPCI[- ]?E(?:xpress)?\s*(?:Gen\s*)?([1-7])(?:\.0)?(?=\b|x)/i);
const pcieLanes = numeric(/\bPCI[- ]?E(?:xpress)?\s*(?:(?:Gen\s*)?[1-7](?:\.0)?\s*)?[x×]\s*(1|2|4|8|16|32)\b/i);
const maxMemory = numeric(/\bmax(?:imum)?\s*(?:supported\s*)?(?:system\s*)?(?:RAM|memory)(?:\s*(?:capacity|size))?\s*[:=]?\s*(\d{1,5})\s*GB\b/i);
const motherboardForm = capture(/\b(Micro[ -]?ATX|M[ -]?ATX|E[ -]?ATX|ATX|Mini[ -]?ITX|Mini[ -]?DTX|SSI[ -]?(?:CEB|EEB))\b/i,
  s => MB_FORM_FACTORS.find(f => compact(f) === compact(s)) ?? 'Micro-ATX');
const psuType = capture(/\b(SFX[- ]?L|SFX|Flex[- ]?ATX|TFX|CRPS|ATX12VO|ATX(?!\s*[23]\.\d))\b/i,
  s => PSU_FORM_FACTORS.find(f => compact(f) === compact(s)) ?? s);
const psuForm: Read<string> = t => psuType(t.replace(/\b(?:10|20|24)[ -]?pin\s*ATX\b/gi, ''));

function kit(t: string) {
  const kits = [...t.matchAll(/\b(?:(\d{1,2})\s*[x×]\s*(\d{1,4})\s*GB|(\d{1,4})\s*GB\s*[x×]\s*(\d{1,2}))\b/gi)];
  const capacities = [...t.matchAll(/\b(?<!\d[.,])(\d{1,4})\s*GB\b(?!\s*\/s\b)/gi)];
  if (/\b(?:VRAM|GDDR\dX?|SSD|HDD|NVMe)\b/i.test(t) || kits.length > 1) return {};
  const match = kits[0];
  if (match) {
    const modules = Number(match[1] ?? match[4]), moduleGB = Number(match[2] ?? match[3]);
    const totalGB = modules * moduleGB;
    if (!modules || modules > 32 || !moduleGB || totalGB > 8192) return {};
    if (capacities.some(c => Number(c[1]) !== totalGB &&
        (c.index! < match.index! || c.index! >= match.index! + match[0].length))) return {};
    return { modules, moduleGB, totalGB };
  }
  const modules = numeric(/\b(?:kit\s+of|module\s+count\s*:?)\s*(\d{1,2})\b/i)(t)
    ?? numeric(/\b(\d{1,2})\s*(?:sticks?|modules?)\b/i)(t);
  const capacity = single(capacities.map(c => Number(c[1])));
  if (/\b(?:per\s+(?:stick|module)|each)\b/i.test(t)) return { modules, moduleGB: capacity };
  if (modules && modules > 1 && !/\b(?:total|kit capacity)\b/i.test(t)) return { modules };
  return { modules, totalGB: capacity };
}

const speed = numeric(/\b(?:LP)?DDR[2345]X?[\s-]+(\d{3,5})\b(?!\s*MHz\b)/i);
const transfers = numeric(/\b(\d{3,5})\s*MT\/?s\b/i);
const memory = {
  // Explicit scoped fields only. Neither stock nor a generic kit title proves these.
  'memory.moduleMpn': choice('Individual module MPN', () => undefined, undefined, ['module part number']),
  'memory.densityGbit': numberField('DRAM die density', 'Gbit', () => undefined, ['DRAM density'], 1, 1024),
  'memory.saleUnit': choice('Advertised sale unit', () => undefined, ['kit','module'], ['memory sale unit']),
  'memory.saleUnits': count('Sale units included', () => undefined, ['included memory units'], 1, 1024),
  'memory.totalGB': numberField('Kit capacity', 'GB', t => kit(t).totalGB, ['capacity', 'size', 'memory size', 'RAM size', 'total capacity', 'kit', 'kit layout'], 1, 8192),
  'memory.modules': count('Modules', t => kit(t).modules, ['module count', 'number of modules', 'number of sticks', 'kit', 'kit layout'], 1, 32),
  'memory.moduleGB': { ...numberField('Per module', 'GB', t => kit(t).moduleGB, ['capacity per module', 'module size', 'kit', 'kit layout'], 1, 1024),
    parse: (v: string) => kit(v).moduleGB ?? numeric(/^\s*(\d{1,4})\s*GB\s*$/i)(v) },
  'memory.type': choice('Memory type', memoryType, MEMORY_TYPES, ['type', 'RAM type', 'memory type']),
  'memory.formFactor': choice('Module format', memoryForm, formFactors, ['form factor', 'module type']),
  'memory.speedMTs': numberField('Data rate', 'MT/s', t => single([speed(t), transfers(t)]), ['memory speed', 'speed', 'data rate', 'bus speed'], 100, 40000),
  'memory.clockMHz': numberField('Advertised clock', 'MHz', numeric(/\b(\d{3,5})\s*MHz\b/i), ['clock frequency', 'memory clock'], 1),
  'memory.cas': count('CAS latency', numeric(/\b(?:CL|CAS(?:\s+latency)?)\s*[:=]?\s*(\d{1,3})\b/i), ['CL', 'CAS latency', 'latency'], 1, 256),
  'memory.timings': choice('Timings', capture(/\b(?:CL|timings?[:\s]*)?(\d{1,3}(?:-\d{1,3}){2,3})\b/i), undefined, ['timings', 'tested latency']),
  'memory.voltageV': numberField('Voltage', 'V', t => /\d\s*[-–/]\s*\d+(?:[.,]\d+)?\s*V\b/i.test(t) ? undefined : numeric(/\b(\d(?:[.,]\d{1,3})?)\s*V(?:olts?)?\b/i)(t), ['voltage', 'DRAM voltage', 'tested voltage'], 0.1, 5),
  'memory.profile': choice('Memory profile', memoryProfile, profiles, ['profile', 'memory profile', 'performance profile']),
  'memory.xmp': flag('Intel XMP', xmp, ['XMP', 'Intel XMP']),
  'memory.expo': flag('AMD EXPO', expo, ['EXPO', 'AMD EXPO']),
  'memory.xmpVersion': choice('XMP version', capture(/\bXMP\)?\s*v?(\d\.\d)\b/i), undefined, ['XMP version']),
  'memory.expoVersion': choice('EXPO version', capture(/\bEXPO\s*v?(\d\.\d)\b/i), undefined, ['EXPO version']),
  'memory.ecc': flag('System ECC', ecc, ['ECC', 'error correction', 'ECC type', 'error checking']),
  'memory.onDieEcc': flag('On-die ECC', presence(/\b(?:on[- ]?die\s+ECC|ODECC)\b/i), ['on-die ECC']),
  'memory.registered': flag('Registered', registered, ['registered', 'buffering', 'buffered/registered']),
  'memory.rank': choice('Rank', memoryRank, ranks, ['rank', 'module rank', 'rank organization']),
  'memory.deviceWidth': numberField('Chip width', 'bits', numeric(/\b[1248]R\s*[x×]\s*(4|8|16)\b/i), ['device width', 'rank organization'], 1, 64),
  'memory.pins': count('Pins', numeric(/\b(\d{2,3})[ -]?pins?\b/i), ['pins', 'number of pins'], 1, 1024),
  'memory.channels': choice('Advertised channels', capture(/\b(single|dual|triple|quad|octa)[ -]channel\b/i, s => s.toLowerCase()), ['single', 'dual', 'triple', 'quad', 'octa'], ['channel configuration']),
  'memory.heatSpreader': flag('Heat spreader', presence(/\bheat[ -]?spreader\b/i), ['heat spreader']),
  'memory.bandwidthCode': choice('PC speed grade', capture(/\b(PC[2345][A-Z]?[ -]?\d{4,6}[A-Z]?)\b/i, uppercase), undefined, ['speed grade']),
  'memory.heightMm': numberField('Module height', 'mm', height, ['height', 'module height'], 1, 200),
  'memory.rgb': flag('RGB lighting', rgb, ['RGB']),
};

const cpuModel = capture(/\b((?:Ryzen\s+[3579]\s+(?:PRO\s+)?\d{4,5}[A-Z0-9]*|(?:Core\s+)?i[3579][ -]?\d{3,5}[A-Z]{0,3}|Core\s+Ultra\s+[3579]\s+\d{3}[A-Z]*|(?:Ryzen\s+)?Threadripper\s+(?:PRO\s+)?\d{4}[A-Z]+|EPYC\s+\d[A-Z0-9]{3,5}|Xeon\s+(?:(?:Gold|Silver|Bronze|Platinum)\s+|[EW]\d?-)?\d{4}[A-Z]*(?:\s+v\d)?))\b/i,
  s => s.replace(/\s+/g, ' '));
const gpuModel = capture(/\b((?:RTX|GTX|GT|RX)\s*\d{3,4}(?:\s*(?:Ti\s*Super|Super|Ti|XTX|XT|GRE|M))?|Arc\s+[AB]\d{3})\b/i,
  s => s.toUpperCase().replace(/^(RTX|GTX|GT|RX|ARC)\s*/, '$1 ').replace(/(\d)\s*([A-Z])/, '$1 $2').replace('TISUPER', 'TI SUPER'));
const cpu = {
  'cpu.model': choice('Processor model', cpuModel, undefined, ['processor model', 'CPU model', 'processor', 'CPU']),
  'cpu.brand': choice('Processor brand', capture(/\b(AMD|Intel|Apple)\b/i, s => s.toLowerCase() === 'amd' ? 'AMD' : s[0]!.toUpperCase() + s.slice(1).toLowerCase()), undefined, ['processor brand', 'CPU brand']),
  'cpu.family': choice('Processor family', capture(/\b(Ryzen\s+[3579]|Core\s+(?:Ultra\s+[3579]|i[3579])|(?:Ryzen\s+)?Threadripper(?:\s+PRO)?|EPYC|Xeon(?:\s+(?:Gold|Silver|Bronze|Platinum))?|Pentium|Celeron)\b/i), undefined, ['processor family']),
  'cpu.gen': count('Generation', numeric(/\b(\d{1,2})(?:st|nd|rd|th)\s+gen(?:eration)?\b/i), ['generation', 'processor generation'], 1),
  'cpu.socket': { ...choice('Socket', socket, undefined, ['socket', 'socket type', 'CPU socket']), parse: socket },
  'cpu.cores': count('Cores', numeric(/\b(\d{1,3})(?:[\s-]*cores?\b|C(?=\s*[/ ]?\s*\d{1,4}T\b))/i), ['cores', 'number of cores', 'total cores', 'core count'], 1, 1024),
  'cpu.threads': count('Threads', t => numeric(/\b(\d{1,4})[\s-]*threads?\b/i)(t) ?? numeric(/\b\d{1,3}C[\s/]*(\d{1,4})T\b/i)(t), ['threads', 'number of threads', 'total threads', 'thread count'], 1, 4096),
  'cpu.baseClockGHz': numberField('Base clock', 'GHz', numeric(/\bbase(?:\s+(?:clock|frequency|speed))?\s*[:=]?\s*(\d(?:[.,]\d+)?)\s*GHz\b/i), ['base clock', 'base frequency', 'base clock speed'], 0.1, 20),
  'cpu.boostClockGHz': numberField('Boost clock', 'GHz', numeric(/\b(?:boost|turbo)(?:\s+(?:clock|frequency|speed))?\s*[:=]?\s*(?:up to\s+)?(\d(?:[.,]\d+)?)\s*GHz\b/i), ['boost clock', 'max boost clock', 'max turbo frequency'], 0.1, 20),
  'cpu.tdp': numberField('TDP', 'W', t => numeric(/\bTDP\s*[:=]?\s*(\d{1,4}(?:[.,]\d+)?)\s*W\b/i)(t) ?? numeric(/\b(\d{1,4}(?:[.,]\d+)?)\s*W\s*TDP\b/i)(t), ['TDP', 'thermal design power'], 1, 2000),
  'cpu.maxTurboPowerW': numberField('Maximum turbo power', 'W', numeric(/\b(?:max(?:imum)?\s+turbo\s+power|MTP)\s*[:=]?\s*(\d{1,4})\s*W\b/i), ['maximum turbo power'], 1, 2000),
  'cpu.l3MB': numberField('L3 cache', 'MB', t => numeric(/\bL3(?:\s+cache)?\s*[:=]?\s*(\d+)\s*MB\b/i)(t) ?? numeric(/\b(\d+)\s*MB\s*L3\b/i)(t), ['L3 cache', 'L3 cache size'], 1),
  'cpu.igpu': flag('Integrated graphics', presence(/\b(?:iGPU|integrated graphics|onboard graphics)\b/i), ['integrated graphics', 'iGPU']),
  'cpu.unlocked': flag('Unlocked multiplier', t => /\b(?:locked multiplier|multiplier locked|not unlocked)\b/i.test(t) ? false : /\bunlocked\b/i.test(t) ? true : undefined, ['unlocked', 'unlocked multiplier']),
  'cpu.memoryType': choice('Memory supported', memoryType, MEMORY_TYPES, ['memory type', 'memory types']),
  'cpu.maxMemoryGB': numberField('Maximum memory', 'GB', maxMemory, ['max memory size', 'maximum memory', 'max memory'], 1),
  'cpu.pcieGen': count('PCIe generation', pcieGen, ['PCI Express revision', 'PCIe generation'], 1, 7),
  'cpu.pcieLanes': count('PCIe lanes', numeric(/\b(\d{1,3})\s*PCI[- ]?e(?:\s*\d(?:\.\d)?)?\s+lanes?\b/i), ['PCIe lanes', 'max number of PCI express lanes'], 1, 512),
};

// An 8-pin EPS supply is not an 8-pin PCIe lead. Connector types without
// explicit counts are not interpreted as one available or required connector.
const connectors12vhpwr = numeric(/\b(\d{1,2})\s*[x×]\s*(?:native\s+)?12VHPWR\b/i);
const connectors12v2x6 = numeric(/\b(\d{1,2})\s*[x×]\s*(?:native\s+)?12V[- ]?2[x×]6\b/i);
const eps = numeric(/\b(\d{1,2})\s*[x×]\s*(?:EPS(?:12V)?|CPU)\s*[\s(]*(?:8|4\+4)[ -]?pin\b/i);
const mainPower = capture(/\b((?:10|20|24))[ -]?pin\s*(?:ATX|motherboard|main power)\b/i, s => s + '-pin');
const gpu = {
  'gpu.model': choice('GPU model', gpuModel, undefined, ['GPU model', 'GPU', 'chipset/GPU model', 'graphics processor']),
  'gpu.brand': choice('Chip vendor', capture(/\b(NVIDIA|AMD|Intel)\b/i, s => /intel/i.test(s) ? 'Intel' : uppercase(s)), undefined, ['GPU brand', 'chipset manufacturer']),
  'gpu.vramGB': numberField('Video memory', 'GB', t => {
    if (/\b(?:DDR[2345]|SSD|HDD|RAM|NVMe)\b/i.test(t)) return undefined;
    return numeric(/\b(?<!\d[.,])(\d{1,3})\s*GB\b(?!\s*\/s\b)/i)(t);
  }, ['VRAM', 'memory size', 'video memory', 'graphics memory'], 1, 2048),
  'gpu.vramType': choice('Video memory type', capture(/\b(GDDR[34567]X?|HBM[123]E?)\b/i, uppercase), undefined, ['memory type', 'VRAM type', 'video memory type']),
  'gpu.busBits': numberField('Memory bus', 'bits', numeric(/\b(\d{2,4})[ -]?bit\b/i), ['memory bus', 'bus width', 'memory interface width'], 1, 16384),
  'gpu.boostMHz': numberField('Boost clock', 'MHz', numeric(/\bboost(?:\s+clock)?\s*[:=]?\s*(\d{3,5})\s*MHz\b/i), ['boost clock'], 1, 50000),
  'gpu.pcieGen': count('PCIe generation', pcieGen, ['PCIe generation'], 1, 7),
  'gpu.pcieLanes': count('PCIe link width', pcieLanes, ['PCIe lanes', 'link width'], 1, 32),
  'gpu.lengthMm': numberField('Card length', 'mm', t => length(t) ?? numeric(/\b(\d{2,3}(?:[.,]\d+)?)\s*mm\s*(?:long|length)\b/i)(t), ['length', 'card length', 'GPU length'], 1, 1000),
  'gpu.heightMm': numberField('Card height', 'mm', height, ['height', 'card height', 'GPU height'], 1, 1000),
  'gpu.thicknessMm': numberField('Card thickness', 'mm', numeric(/\bthickness\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*mm\b/i), ['thickness', 'card thickness'], 1, 1000),
  'gpu.slots': numberField('Slot thickness', 'slots', t => numeric(/\b(\d(?:[.,]\d{1,2})?)[ -]?slots?\b/i)(t) ??
    (/\bdual[ -]?slot\b/i.test(t) ? 2 : /\btriple[ -]?slot\b/i.test(t) ? 3 : /\bsingle[ -]?slot\b/i.test(t) ? 1 : undefined), ['slot width', 'slots'], 0.1, 10),
  'gpu.tdp': numberField('TDP', 'W', cpu['cpu.tdp'].read, ['TDP'], 1, 5000),
  'gpu.boardPowerW': numberField('Board power', 'W', numeric(/\b(?:TBP|TGP|(?:total|typical)\s+(?:board|graphics)\s+power)\s*[:=]?\s*(\d{1,4})\s*W\b/i), ['total board power', 'total graphics power', 'TGP', 'TBP'], 1, 5000),
  'gpu.minPsuW': numberField('Minimum power supply', 'W', t => numeric(/\b(?:min(?:imum)?|required)\s*(?:system\s*)?(?:PSU|power supply|power)\s*[:=]?\s*(\d{2,4})\s*W\b/i)(t)
    ?? numeric(/\b(?:min(?:imum)?|required)\s+(\d{2,4})\s*W\s*(?:PSU|power supply)\b/i)(t), ['minimum PSU', 'required system power', 'minimum power supply'], 1, 10000),
  'gpu.recommendedPsuW': numberField('Recommended power supply', 'W', numeric(/\brecommended\s*(?:system\s*)?(?:PSU|power supply|power)\s*[:=]?\s*(\d{2,4})\s*W\b/i), ['recommended PSU', 'recommended power supply'], 1, 10000),
  'gpu.connectors8Pin': count('8-pin PCIe inputs', numeric(/\b(\d{1,2})\s*[x×]\s*(?:PCI[- ]?e\s*)?8[ -]?pin\b/i), ['8-pin power inputs']),
  'gpu.connectors6Pin': count('6-pin PCIe inputs', numeric(/\b(\d{1,2})\s*[x×]\s*(?:PCI[- ]?e\s*)?6[ -]?pin\b/i), ['6-pin power inputs']),
  'gpu.connectors12vhpwr': count('12VHPWR inputs', connectors12vhpwr, ['12VHPWR inputs']),
  'gpu.connectors12v2x6': count('12V-2x6 inputs', connectors12v2x6, ['12V-2x6 inputs']),
  'gpu.hdmiPorts': count('HDMI outputs', numeric(/\b(\d{1,2})\s*[x×]\s*HDMI\b/i), ['HDMI ports']),
  'gpu.displayPorts': count('DisplayPort outputs', numeric(/\b(\d{1,2})\s*[x×]\s*(?:DisplayPort|DP)\b/i), ['DisplayPort ports']),
  'gpu.lowProfile': flag('Low profile', presence(/\blow[ -]?profile\b/i), ['low profile']),
};

const motherboard = {
  'motherboard.model': choice('Board model', capture(/\b(?:board|motherboard)\s+model\s*[:#]\s*([\w.-]+(?:[ -][\w.-]+){0,6})(?=[,;|\n]|$)/i), undefined, ['motherboard model', 'board model', 'model']),
  'motherboard.revision': choice('PCB revision', capture(/\b(?:PCB\s+)?rev(?:ision)?[.:\s]*([A-Z]?\d+(?:\.\d+)*[A-Z]?)\b/i), undefined, ['revision', 'PCB revision', 'board revision']),
  'motherboard.biosVersion': choice('Installed BIOS', capture(/\b(?:installed|current)\s+(?:UEFI|BIOS)(?:\s+version)?\s*[:=]?\s*([A-Z0-9.-]*\d[A-Z0-9.-]*)\b/i), undefined, ['installed BIOS', 'current BIOS', 'BIOS version']),
  'motherboard.socket': { ...choice('CPU socket', socket, undefined, ['socket type', 'socket', 'CPU socket']), parse: socket },
  'motherboard.chipset': choice('Chipset', capture(/\b([ABHXZQW]\d{3}[AE]?|TRX[45]0|WRX[89]0|C[26]\d{2})\b/i, uppercase), undefined, ['chipset', 'chipset marketing name', 'motherboard chipset']),
  'motherboard.formFactor': choice('Form factor', motherboardForm, MB_FORM_FACTORS, ['form factor', 'motherboard form factor']),
  'motherboard.memoryType': choice('Memory generation', memoryType, MEMORY_TYPES, ['memory type', 'RAM type']),
  'motherboard.memoryFormFactor': choice('Memory format', memoryForm, formFactors, ['memory type', 'memory form factor', 'module type']),
  'motherboard.memorySlots': count('Memory slots', numeric(/\b(\d{1,2})\s*(?:[x×]\s*)?(?:DDR[2345]\s+)?(?:[CLUR]*DIMMs?|(?:RAM|memory)\s+slots?)\b(?!\s+(?:free|available|unused|open))/i),
    ['memory slots', 'number of memory slots', 'memory qty', 'DIMM slots']),
  'motherboard.freeMemorySlots': count('Free memory slots', numeric(/\b(\d{1,2})\s+(?:free|available|unused|open)\s+(?:[CLUR]*DIMMs?|(?:RAM|memory)\s+slots?)\b/i), ['free memory slots', 'available memory slots']),
  'motherboard.maxMemoryGB': numberField('Maximum memory', 'GB', maxMemory, ['max memory', 'maximum memory capacity', 'maximum RAM capacity', 'maximum memory supported'], 1),
  'motherboard.maxModuleGB': numberField('Limit per module', 'GB', numeric(/\b(?:max(?:imum)?\s*)?(\d{1,4})\s*GB\s*(?:per|\/)\s*(?:DIMM|slot|module)\b/i), ['max memory per slot', 'max module size'], 1),
  'motherboard.maxMemoryMTs': numberField('Maximum memory rate', 'MT/s', numeric(/\b(?:max(?:imum)?|up to)\s*(?:memory (?:speed|rate))?\s*[:=]?\s*(\d{3,5})\s*MT\/?s\b/i), ['max memory speed', 'maximum memory speed'], 100, 40000),
  'motherboard.maxMemoryVoltageV': numberField('Memory voltage limit', 'V', numeric(/\bmax(?:imum)?\s+(?:RAM|DRAM|memory)\s+voltage\s*[:=]?\s*(\d(?:[.,]\d+)?)\s*V\b/i), ['maximum memory voltage', 'max DRAM voltage'], 0.1, 5),
  'motherboard.memoryRank': choice('Supported rank', memoryRank, ranks, ['memory rank']),
  'motherboard.memoryProfile': choice('Memory profile', memoryProfile, profiles, ['memory profile', 'performance profile']),
  'motherboard.ecc': flag('ECC operation', t => /\b(?:non[- ]?ECC mode|ECC modules?\s+in non[- ]?ECC)\b/i.test(t) ? false :
    /\b(?:supports?\s+ECC|ECC\s+(?:support|operation|mode)|non[- ]?ECC only)\b/i.test(t) ? ecc(t) : undefined, ['ECC support', 'ECC operation']),
  'motherboard.registered': flag('Registered memory', registered, ['registered memory']),
  'motherboard.m2Slots': count('M.2 sockets', numeric(/\b(\d{1,2})\s*(?:[x×]\s*)?M\.2\b(?!\s+(?:free|available|unused|open))/i), ['M.2 slots', 'M.2 (Qty)', 'number of M.2 slots']),
  'motherboard.freeM2Slots': count('Free M.2 sockets', numeric(/\b(\d{1,2})\s+(?:free|available|unused|open)\s+M\.2\b/i), ['free M.2 slots', 'available M.2 slots']),
  'motherboard.sataPorts': count('SATA ports', numeric(/\b(\d{1,2})\s*(?:[x×]\s*)?SATA\b(?!\s+(?:free|available|unused|open))/i), ['SATA ports', 'SATA 6G (Qty)', 'number of SATA ports']),
  'motherboard.freeSataPorts': count('Free SATA ports', numeric(/\b(\d{1,2})\s+(?:free|available|unused|open)\s+SATA\b/i), ['free SATA ports', 'available SATA ports']),
  'motherboard.pcieGen': count('Advertised PCIe generation', pcieGen, ['PCIe generation'], 1, 7),
  'motherboard.pcieX16Slots': count('PCIe x16 slots', numeric(/\b(\d{1,2})\s*(?:[x×]\s*)?PCI[- ]?e\s*(?:[1-7]\.0\s*)?x16\s*slots?\b/i), ['PCIe x16 slots', 'PCI-E x16 slot (Qty)']),
  'motherboard.freePcieX16Slots': count('Free PCIe x16 slots', numeric(/\b(\d{1,2})\s+(?:free|available|unused|open)\s+PCI[- ]?e\s*x16\b/i), ['free PCIe x16 slots', 'available PCIe x16 slots']),
  'motherboard.mainPower': choice('Main power', mainPower, undefined, ['main power', 'motherboard power connector']),
  'motherboard.connectorsEps8Pin': count('EPS 8-pin inputs', eps, ['EPS inputs', 'EPS 8-pin inputs']),
  'motherboard.wifi': flag('Wi-Fi', presence(/\bWi[- ]?Fi\b/i), ['Wi-Fi', 'onboard Wi-Fi']),
  'motherboard.wifiStandard': choice('Wi-Fi generation', capture(/\bWi[- ]?Fi\s*([4567]E?)\b/i, uppercase), undefined, ['Wi-Fi generation']),
  'motherboard.bluetooth': flag('Bluetooth', presence(/\bBluetooth\b/i), ['Bluetooth']),
  'motherboard.lanSpeed': choice('Ethernet speed', capture(/\b(\d{1,3}(?:\.\d)?\s*GbE)\b/i, compact), undefined, ['LAN speed', 'ethernet speed']),
};

const forms = ['M.2 2230', 'M.2 2242', 'M.2 2260', 'M.2 2280', 'M.2 22110', 'M.2 25110', '2.5"', '3.5"', 'U.2', 'U.3', 'mSATA', 'PCIe AIC', 'E1.S', 'E1.L', 'E3.S', 'E3.L'];
const storageForm = capture(/\b(M\.2\s*[- ]?(?:2230|2242|2260|2280|22110|25110)\b|[23]\.5[ -]*(?:"|in(?:ch(?:es)?)?\b)|U\.[23]\b|mSATA\b|PCIe AIC\b|E[13]\.[SL]\b)/i,
  s => /^[23]\.5/.test(s) ? s.slice(0, 3) + '"' : forms.find(f => compact(f) === compact(s)) ?? s);
const storageProtocol = capture(/\b(NVMe|SATA|SAS|USB)\b/i, s => /^NVMe$/i.test(s) ? 'NVMe' : uppercase(s));
const driveCapacity: Read<number> = t => {
  const sizes = [...t.matchAll(/\b(?<!\d[.,])(\d{1,6}(?:[.,]\d{1,2})?)\s*(TB|GB)\b(?!\s*(?:\/s\b|(?:SLC\s*)?cache|DRAM|RAM|VRAM|G?DDR\d))/gi)];
  return single(sizes.map(m => Number(m[1]!.replace(',', '.')) * (m[2]!.toLowerCase() === 'tb' ? 1000 : 1)));
};
const media: Read<string> = t => single([
  /\bNVMe\b/i.test(t) ? 'nvme' : undefined,
  /\bSSD\b/i.test(t) && /\bSATA\b/i.test(t) ? 'ssd_sata' : undefined,
  /\b(?:HDD|hard (?:disk|drive))\b/i.test(t) ? 'hdd' : undefined,
  /\bSAS\b/i.test(t) ? 'sas' : undefined,
  /\beMMC\b/i.test(t) ? 'emmc' : undefined,
  /\b(?:SSHD|hybrid drive)\b/i.test(t) ? 'hybrid' : undefined,
  /\bOptane\b/i.test(t) ? 'optane' : undefined,
]);
const storage = {
  'storage.binaryGiB': numberField('Binary capacity', 'GiB', () => undefined, ['binary capacity'], 0.1),
  'storage.logicalSectorBytes': numberField('Logical sector size', 'B', () => undefined, ['logical sector size'], 1, 65536),
  'storage.physicalSectorBytes': numberField('Physical sector size', 'B', () => undefined, ['physical sector size'], 1, 65536),
  'storage.powerW': numberField('Stated drive load', 'W', () => undefined, ['drive power'], 0.01),
  'storage.capacityGB': numberField('Drive capacity', 'GB', driveCapacity, ['capacity', 'storage capacity', 'size', 'hard drive capacity', 'SSD capacity'], 0.1),
  'storage.media': choice('Storage class', media, STORAGE_MEDIA, ['media', 'storage media', 'drive type']),
  'storage.solidState': flag('Solid state', t => single([/\b(?:SSD|solid[ -]state)\b/i.test(t) ? true : undefined, /\bHDD\b/i.test(t) ? false : undefined]), ['solid state']),
  'storage.protocol': choice('Protocol', storageProtocol, ['NVMe', 'SATA', 'SAS', 'USB'], ['protocol', 'interface', 'storage interface']),
  'storage.formFactor': choice('Physical format', storageForm, forms, ['form factor', 'drive form factor']),
  'storage.m2Key': choice('M.2 key', t => capture(/\b(B\s*\+\s*M|B|M)[ -]?key\b/i, compact)(t) ??
    capture(/\bkey[ -]?(B\s*\+\s*M|B|M)\b/i, compact)(t), ['M', 'B', 'B+M'], ['M.2 key', 'keying']),
  'storage.pcieGen': count('PCIe generation', pcieGen, ['PCIe generation', 'interface'], 1, 7),
  'storage.pcieLanes': count('PCIe link width', pcieLanes, ['PCIe lanes', 'interface'], 1, 32),
  'storage.interface': choice('Interface', t => {
    const generation = pcieGen(t), width = pcieLanes(t);
    if (generation && width) return 'PCIe ' + generation + '.0 x' + width;
    return capture(/\b(SATA III|SAS (?:6|12|24)Gb\/s|USB)\b/i)(t);
  }, undefined, ['storage interface', 'drive interface', 'interface']),
  'storage.nand': choice('NAND type', capture(/\b((?:3D\s+)?[SMTQ]LC)\b/i, s => uppercase(s).replace(/\s+/, ' ')), undefined, ['NAND type', 'flash type']),
  'storage.enterprise': flag('Enterprise class', presence(/\b(?:enterprise|datacenter|data center)\b/i), ['enterprise']),
  'storage.rpm': numberField('Spindle speed', 'RPM', numeric(/\b(\d{3,5})\s*RPM\b/i), ['RPM', 'rotation speed', 'spindle speed'], 1, 50000),
  'storage.tbw': numberField('Endurance', 'TBW', numeric(/\b(?<!\d[.,])(\d{1,6})\s*TBW\b/i), ['TBW', 'endurance', 'terabytes written'], 1),
  'storage.readMBs': numberField('Read speed', 'MB/s', t => numeric(/\bread(?:\s+speed)?\s*[:=]?\s*(?:up to\s+)?(\d{2,6})\s*MB\/s\b/i)(t) ??
    numeric(/\b(?<!\d[.,])(\d{2,6})\s*MB\/s\s*(?:sequential\s+)?read\b/i)(t), ['read speed', 'sequential read'], 1),
  'storage.writeMBs': numberField('Write speed', 'MB/s', t => numeric(/\bwrite(?:\s+speed)?\s*[:=]?\s*(?:up to\s+)?(\d{2,6})\s*MB\/s\b/i)(t) ??
    numeric(/\b(?<!\d[.,])(\d{2,6})\s*MB\/s\s*(?:sequential\s+)?write\b/i)(t), ['write speed', 'sequential write'], 1),
  'storage.dramCache': flag('DRAM cache', t => /\b(?:DRAM[ -]?less|no DRAM)\b/i.test(t) ? false : /\b(?:with DRAM|DRAM cache)\b/i.test(t) ? true : undefined, ['DRAM cache']),
  'storage.heatsink': flag('Heatsink', presence(/\bheat[ -]?sink\b/i), ['heatsink']),
};

const psu = {
  'psu.watts': numberField('Output power', 'W', t => numeric(/\b(\d{2,4})\s*W(?:atts?)?\b(?!\s*(?:GPU|PCI[- ]?e|cable|connector|peak|12V))/i)(t), ['wattage', 'output power', 'continuous power W', 'maximum power'], 1, 10000),
  'psu.efficiency': choice('Efficiency rating', t => {
    const rating = capture(/\b80\s*(?:\+|Plus)\s*(?:230V\s+EU\s+)?(Titanium|Platinum|Gold|Silver|Bronze|White)\b/i, uppercase)(t);
    return rating ? PSU_EFFICIENCY.find(s => uppercase(s).endsWith(rating)) : undefined;
  }, PSU_EFFICIENCY, ['80 Plus certification', 'efficiency rating', 'efficiency']),
  'psu.modularity': choice('Modularity', capture(/\b(full(?:y)?|semi|non)[ -]?modular\b/i, s => /^semi/i.test(s) ? 'Semi' : /^non/i.test(s) ? 'Non-modular' : 'Full'), PSU_MODULARITY, ['modularity', 'cable management']),
  'psu.formFactor': choice('Power supply format', psuForm, PSU_FORM_FACTORS, ['form factor', 'PSU form factor']),
  'psu.atx3': flag('ATX 3.x', presence(/\bATX\s*3\.\d\b/i), ['ATX 3.x']),
  'psu.atxVersion': choice('ATX standard', capture(/\bATX\s*([23]\.\d{1,2})\b/i), undefined, ['ATX version']),
  'psu.lengthMm': numberField('Power supply length', 'mm', length, ['length', 'PSU length'], 1, 1000),
  'psu.mainPower': choice('Main power', mainPower, undefined, ['main power', 'motherboard power connector']),
  'psu.connectorsEps8Pin': count('EPS 8-pin connectors', eps, ['EPS 8-pin connectors', 'CPU 8-pin connectors']),
  'psu.sataPower': count('SATA power connectors', numeric(/\b(\d{1,2})\s*[x×]\s*SATA(?:\s+power)?\b/i), ['SATA power connectors', 'SATA connectors']),
  'psu.connectors8Pin': count('PCIe 8-pin connectors', t => numeric(/\b(\d{1,2})\s*[x×]\s*PCI[- ]?e\s*(?:8|6\+2)[ -]?pin\b/i)(t) ?? numeric(/\b(\d{1,2})\s*[x×]\s*(?:8|6\+2)[ -]?pin\s*PCI[- ]?e\b/i)(t), ['PCIe 8-pin connectors', 'PCIe 6+2-pin connectors']),
  'psu.connectors6Pin': count('PCIe 6-pin connectors', t => numeric(/\b(\d{1,2})\s*[x×]\s*PCI[- ]?e\s*6[ -]?pin\b/i)(t) ?? numeric(/\b(\d{1,2})\s*[x×]\s*6[ -]?pin\s*PCI[- ]?e\b/i)(t), ['PCIe 6-pin connectors']),
  'psu.connectors12vhpwr': count('12VHPWR connectors', connectors12vhpwr, ['12VHPWR connectors']),
  'psu.connectors12v2x6': count('12V-2x6 connectors', connectors12v2x6, ['12V-2x6 connectors']),
  'psu.rail12vA': numberField('12 V output', 'A', numeric(/\b12V(?:\s+rail)?\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*A\b/i), ['12V rail'], 0.1, 1000),
};

const radiator = numeric(/\b(\d{2,3})\s*mm\s*(?:rad(?:iator)?|AIO)\b/i);
const fanSize = numeric(/(?:\b|(?<=\d[x×]))(\d{2,3})\s*mm\s*(?:(?:PWM|case)\s+)?fans?\b/i);
const chassis = {
  'case.type': choice('Chassis type', capture(/\b(full[ -]tower|mid[ -]tower|mini[ -]tower|SFF|HTPC|open[ -]frame|rack[ -]?mount|desktop)\b/i, s => s.replace('-', ' ')), undefined, ['case type', 'chassis type']),
  'case.motherboardFormFactor': choice('Board format', t => motherboardForm(t.replace(/\bATX\s+(?:PSU|power supply)\b/gi, '')), MB_FORM_FACTORS, ['motherboard form factor', 'motherboard support']),
  'case.psuFormFactor': choice('Power supply format', t => {
    const m = t.match(/\b(?:SFX[- ]?L|SFX|Flex ATX|TFX|ATX)\s+(?:PSU|power supply)\b/i);
    return m ? psuForm(m[0]) : undefined;
  }, PSU_FORM_FACTORS, ['PSU form factor', 'PSU support']),
  'case.maxGpuMm': numberField('GPU length clearance', 'mm', numeric(/\b(?:GPU|graphics card|video card)\s*(?:max(?:imum)?\s*)?(?:length|clearance|support)?\s*[:=]?\s*(?:up to\s*)?(\d{2,3}(?:[.,]\d+)?)\s*mm\b/i), ['maximum GPU length', 'GPU clearance', 'max graphics card length'], 1, 2000),
  'case.maxGpuHeightMm': numberField('GPU height clearance', 'mm', numeric(/\b(?:GPU|graphics card|video card)\s*height\s*[:=]?\s*(\d{2,3}(?:[.,]\d+)?)\s*mm\b/i), ['maximum GPU height'], 1, 2000),
  'case.maxGpuSlots': numberField('GPU slot clearance', 'slots', numeric(/\b(?:up to|max(?:imum)?)\s*(\d(?:[.,]\d+)?)[ -]slots?\s*(?:GPU|graphics card)\b/i), ['max GPU slots'], 0.1, 16),
  'case.maxCoolerMm': numberField('CPU cooler clearance', 'mm', numeric(/\b(?:CPU\s+)?cooler\s*(?:height|clearance|support)?\s*[:=]?\s*(?:up to\s*)?(\d{2,3}(?:[.,]\d+)?)\s*mm\b/i), ['maximum CPU cooler height', 'CPU cooler clearance'], 1, 1000),
  'case.maxPsuMm': numberField('Power supply clearance', 'mm', numeric(/\b(?:PSU|power supply)\s*(?:length|clearance)\s*[:=]?\s*(?:up to\s*)?(\d{2,3}(?:[.,]\d+)?)\s*mm\b/i), ['maximum PSU length', 'PSU clearance'], 1, 1000),
  'case.radiatorMm': numberField('Radiator size', 'mm', radiator, ['radiator size', 'radiator support'], 1, 1000),
  'case.fanSizeMm': numberField('Fan size', 'mm', fanSize, ['fan size', 'fan support'], 1, 500),
  'case.maxFanThicknessMm': numberField('Fan thickness clearance', 'mm', numeric(/\bmax(?:imum)?\s+fan thickness\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*mm\b/i), ['maximum fan thickness'], 1, 500),
  'case.bays35': count('3.5-inch bays', numeric(/\b(\d{1,2})\s*[x×]\s*3\.5\s*(?:"|in(?:ch)?)\s*(?:drive\s+)?bays?\b/i), ['3.5 inch bays']),
  'case.bays25': count('2.5-inch bays', numeric(/\b(\d{1,2})\s*[x×]\s*2\.5\s*(?:"|in(?:ch)?)\s*(?:drive\s+)?bays?\b/i), ['2.5 inch bays']),
  'case.volumeL': numberField('Volume', 'L', numeric(/\b(\d{1,3}(?:[.,]\d+)?)\s*(?:L|liters?|litres?)\b/i), ['volume'], 0.1, 2000),
  'case.temperedGlass': flag('Tempered glass', presence(/\btempered glass\b/i), ['tempered glass']),
  'case.rgb': flag('RGB lighting', rgb, ['RGB']),
};

const cooler = {
  'cooler.type': choice('Cooling method', t => single([
    /\b(?:AIO|all[ -]in[ -]one liquid)\b/i.test(t) ? 'AIO liquid' : undefined,
    /\b(?:air cooler|air cooling|tower cooler)\b/i.test(t) ? 'Air' : undefined,
    /\b(?:passive|fanless)\b/i.test(t) ? 'Passive' : undefined,
    /\bcustom loop\b/i.test(t) ? 'Custom loop' : undefined,
  ]), ['AIO liquid', 'Air', 'Passive', 'Custom loop'], ['cooler type', 'cooling method']),
  'cooler.socket': { ...choice('Socket', socket, undefined, ['socket', 'compatible socket', 'socket support']), parse: socket },
  'cooler.heightMm': numberField('Height', 'mm', height, ['height', 'cooler height'], 1, 1000),
  'cooler.radiatorMm': numberField('Radiator size', 'mm', t => radiator(t) ?? numeric(/\b(?:AIO|radiator)\s*[:=]?\s*(\d{2,3})\s*mm\b/i)(t), ['radiator size'], 1, 1000),
  'cooler.tdpRating': numberField('TDP rating', 'W', cpu['cpu.tdp'].read, ['TDP', 'TDP rating'], 1, 3000),
  'cooler.fanCount': count('Fans', numeric(/\b(\d{1,2})\s*(?:[x×]\s*(?:\d{2,3}\s*mm\s*)?)?(?:PWM\s+)?fans?\b/i), ['fan count', 'number of fans']),
  'cooler.fanSizeMm': numberField('Fan size', 'mm', fanSize, ['fan size'], 1, 500),
  'cooler.heatPipes': count('Heat pipes', numeric(/\b(\d{1,2})\s*heat[ -]?pipes?\b/i), ['heat pipes']),
  'cooler.noiseDba': numberField('Noise level', 'dBA', noise, ['noise level', 'sound level'], 0, 160),
  'cooler.rgb': flag('RGB lighting', rgb, ['RGB']),
};
const fan = {
  'fan.sizeMm': numberField('Fan size', 'mm', t => fanSize(t) ?? numeric(/\b(\d{2,3})\s*mm\b(?!\s*thick)/i)(t), ['size', 'fan size', 'diameter'], 1, 500),
  'fan.thicknessMm': numberField('Thickness', 'mm', t => numeric(/\bthickness\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\s*mm\b/i)(t) ??
    numeric(/\b(\d{1,3}(?:[.,]\d+)?)\s*mm\s*thick\b/i)(t), ['thickness', 'fan thickness'], 1, 300),
  'fan.rpmMax': numberField('Maximum speed', 'RPM', numeric(/\b(\d{2,5})\s*RPM\b/i), ['max RPM', 'maximum speed', 'fan speed'], 1, 100000),
  'fan.cfm': numberField('Airflow', 'CFM', numeric(/\b(\d{1,4}(?:[.,]\d+)?)\s*CFM\b/i), ['airflow', 'air flow'], 0, 10000),
  'fan.staticPressure': numberField('Static pressure', 'mmH₂O', numeric(/\b(\d{1,3}(?:[.,]\d+)?)\s*mm\s*H[2₂]O\b/i), ['static pressure'], 0, 1000),
  'fan.noiseDba': numberField('Noise level', 'dBA', noise, ['noise level', 'sound level'], 0, 160),
  'fan.connector': choice('Connector', capture(/\b([234])[ -]?pin\b/i, s => s + '-pin'), ['2-pin', '3-pin', '4-pin'], ['connector', 'power connector']),
  'fan.pwm': flag('PWM control', presence(/\bPWM\b/i), ['PWM']),
  'fan.packCount': count('Fans per pack', numeric(/\b(\d{1,2})[ -]?pack\b/i), ['pack size', 'fan count'], 1),
  'fan.rgb': flag('RGB lighting', rgb, ['RGB']),
};

export const internal = {
  memory, cpu, gpu, motherboard, storage, psu, case: chassis, cpu_cooler: cooler, case_fan: fan,
} as const satisfies HardwareSchema;
