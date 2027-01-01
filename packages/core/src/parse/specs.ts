import { findCpu } from '../taxonomy/cpu.js';
import { findGpu, findAllGpus, IGPU_PATTERNS, GPU_AIB_BRANDS } from '../taxonomy/gpu.js';
import { findBrand } from '../taxonomy/brands.js';
import { CATEGORY_SIGNATURES, PC_SIGNATURES } from '../taxonomy/categories.js';
import type { PartCategory, SystemType } from '../taxonomy/categories.js';
import {
  CHIPSETS, FAULT_TYPES, LISTING_FLAG_PATTERNS, PC_INCLUDES, PSU_EFFICIENCY,
  RESOLUTIONS, KEY_SWITCHES, KEYBOARD_SIZES,
} from '../taxonomy/hardware.js';
import type {
  MemoryType, MemoryFormFactor, StorageMedia, StorageFormFactor,
  PsuEfficiency, MbFormFactor, PanelType, OperatingSystem, FaultTypeId, PcIncludeId, ListingFlagId,
} from '../taxonomy/hardware.js';
import type {
  CpuSpec, GpuSpec, MemorySpec, StorageSpec, PsuSpec, DisplaySpec, MotherboardSpec,
  CaseSpec, CoolerSpec, FanSpec, NetworkSpec, PeripheralSpec,
  PcSpecs, PartSpecs, SpecProvenance, SpecSource,
} from '../types/listing.js';
import { cleanTitle, foldText } from './text.js';
import { contextOf, distanceTo, plausibleRam, plausibleStorage, plausibleVram, scanQuantities } from './units.js';
import type { Quantity } from './units.js';

export interface ExtractInput {
  title: string;
  description?: string;
  /** Provider-supplied structured attributes; these always win over text. */
  structured?: Record<string, string | number | boolean | undefined>;
  category?: PartCategory;
  systemType?: SystemType;
}

export interface ExtractResult<T> {
  specs: T;
  provenance: SpecProvenance;
  flags: ListingFlagId[];
}

/** Records where each spec field came from so the UI can dim guesses. */
class Prov {
  readonly map: SpecProvenance = {};
  set(path: string, source: SpecSource, confidence: number) {
    const prev = this.map[path];
    if (!prev || prev.confidence < confidence) this.map[path] = { source, confidence };
  }
}

const RAM_MARKER = /\b(ddr[2345]|lpddr\d?x?|ram|memory|dimm|sodimm|udimm|rdimm|arbeitsspeicher|memoria)\b/i;
const STORAGE_MARKER = /\b(ssd|nvme|hdd|m\.?2|sata|hard\s*drive|hard\s*disk|storage|emmc|festplatte|u\.2|sas|pcie\s*gen\s*[345]\s*(ssd|drive))\b/i;
const VRAM_MARKER = /\b(gddr\d?x?|vram|video\s*memory|graphics\s*(card|memory)|geforce|radeon|rtx|gtx|\brx\s*\d|arc\s*[ab]\d|quadro)\b/i;

function best(text: string, q: Quantity): 'ram' | 'storage' | 'vram' | null {
  if (q.kind !== 'capacity') return null;
  // When labels on both sides tie, the label immediately after the number
  // wins. "32GB DDR4 1TB NVMe" contains a drive, not a 1TB RAM kit.
  const tail = text.slice(q.end, q.end + 28).trimStart();
  if (tail.search(VRAM_MARKER) === 0 && /^(gddr|vram|video memory)/i.test(tail)) return 'vram';
  if (tail.search(STORAGE_MARKER) === 0) return 'storage';
  if (tail.search(RAM_MARKER) === 0 && plausibleRam(q.value)) return 'ram';
  const d = {
    ram: distanceTo(text, q, RAM_MARKER),
    storage: distanceTo(text, q, STORAGE_MARKER),
    vram: distanceTo(text, q, VRAM_MARKER),
  };
  const entries = (Object.entries(d) as Array<['ram' | 'storage' | 'vram', number]>)
    .filter(([k, v]) => v <= 18 && (k === 'ram' ? plausibleRam(q.value) : k === 'vram' ? plausibleVram(q.value) : plausibleStorage(q.value)))
    .sort((a, b) => a[1] - b[1]);
  return entries[0]?.[0] ?? null;
}

// ─── CPU ────────────────────────────────────────────────────────────────────

export function extractCpu(text: string, prov?: Prov, prefix = 'cpu'): CpuSpec | undefined {
  const hit = findCpu(text);
  if (!hit) return undefined;
  const conf = hit.exact ? 0.95 : 0.72;
  prov?.set(`${prefix}.model`, 'title', conf);
  const spec: CpuSpec = {
    brand: hit.brand,
    family: hit.family,
    model: hit.name,
    gen: hit.gen,
    cores: hit.cores,
    threads: hit.threads,
    socket: hit.socket,
    tdp: hit.tdp,
    igpu: hit.igpu,
    unlocked: hit.unlocked,
    tier: hit.tier,
  };
  // An explicit core count in the text beats the table default.
  const cores = text.match(/\b(\d{1,2})[\s-]*(?:core|cores|kern)\b/i);
  if (cores) {
    const n = Number(cores[1]);
    if (n >= 1 && n <= 128) { spec.cores = n; prov?.set(`${prefix}.cores`, 'title', 0.85); }
  }
  const threads = text.match(/\b(\d{1,3})[\s-]*(?:thread|threads)\b/i);
  if (threads) {
    const n = Number(threads[1]);
    if (n >= 1 && n <= 256) { spec.threads = n; prov?.set(`${prefix}.threads`, 'title', 0.85); }
  }
  const ghz = text.match(/(\d(?:[.,]\d{1,2})?)\s*ghz/i);
  if (ghz) spec.boostClockGHz = Number(ghz[1]!.replace(',', '.'));
  if (spec.socket) prov?.set(`${prefix}.socket`, 'inferred', hit.exact ? 0.9 : 0.6);
  return spec;
}

// ─── GPU ────────────────────────────────────────────────────────────────────

export function extractGpu(text: string, qs: Quantity[], prov?: Prov, prefix = 'gpu'): GpuSpec | undefined {
  const model = findGpu(text);
  if (!model) {
    if (IGPU_PATTERNS.test(text)) {
      prov?.set(`${prefix}.integrated`, 'title', 0.8);
      return { integrated: true, brand: /radeon|vega/i.test(text) ? 'AMD' : /apple|m[1-4]/i.test(text) ? 'Apple' : 'Intel' };
    }
    return undefined;
  }
  prov?.set(`${prefix}.model`, 'title', 0.92);
  const spec: GpuSpec = {
    brand: model.brand,
    model: model.name,
    modelId: model.id,
    series: model.series,
    segment: model.segment,
    vramGB: model.vramGB,
    tier: model.tier,
    integrated: false,
  };
  prov?.set(`${prefix}.vramGB`, 'inferred', 0.75);

  // An explicit VRAM figure near the GPU name overrides the table, but only
  // when it is plausible for that card — listings routinely mix RAM into the
  // GPU phrase ("RTX 3060 32GB" is a 12GB card in a 32GB machine).
  const vramQ = qs.find((q) => q.kind === 'capacity' && plausibleVram(q.value) && best(text, q) === 'vram');
  if (vramQ && Math.abs(vramQ.value - model.vramGB) <= model.vramGB && vramQ.value <= model.vramGB * 2) {
    spec.vramGB = vramQ.value;
    prov?.set(`${prefix}.vramGB`, 'title', 0.88);
  }
  const vramType = text.match(/\b(gddr\d x?|gddr\dx?|hbm\d?e?)\b/i);
  if (vramType) spec.vramType = vramType[1]!.toUpperCase().replace(/\s+/g, '');
  const aib = GPU_AIB_BRANDS.find((b) => new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
  if (aib) spec.aib = aib;
  const len = qs.find((q) => q.kind === 'length' && q.value >= 140 && q.value <= 420 && /length|long|mm\s*(long|length)/i.test(contextOf(text, q)));
  if (len) spec.lengthMm = len.value;
  return spec;
}

// ─── Memory ─────────────────────────────────────────────────────────────────

export function extractMemory(text: string, qs: Quantity[], prov?: Prov, prefix = 'memory'): MemorySpec | undefined {
  const spec: MemorySpec = {};
  let found = false;

  const type = text.match(/\b(lpddr[45]x?|ddr[2345])\b/i);
  if (type) { spec.type = type[1]!.toUpperCase() as MemoryType; found = true; prov?.set(`${prefix}.type`, 'title', 0.9); }

  const ff = text.match(/\b(so[- ]?dimm|rdimm|lrdimm|udimm|dimm|camm2)\b/i);
  if (ff) {
    spec.formFactor = ff[1]!.toUpperCase().replace(/[- ]/g, '') as MemoryFormFactor;
    found = true;
    prov?.set(prefix + '.formFactor', 'title', 0.9);
  }

  // Associate a multiplier only with the capacity it qualifies. A 2x1TB
  // drive array or a 2x16GB GPU pair is not a memory kit.
  for (const q of qs) {
    if (q.kind !== 'capacity' || !plausibleRam(q.value)) continue;
    const before = text.slice(Math.max(0, q.index - 12), q.index);
    const after = text.slice(q.end, q.end + 12);
    const kit = before.match(/\b(\d{1,2})\s*[x×]\s*$/i) ?? after.match(/^\s*[x×]\s*(\d{1,2})\b/i);
    if (!kit || !/gb$/i.test(q.raw)) continue;
    const label = best(text, q);
    if (label === 'storage' || label === 'vram' || (!type && label !== 'ram')) continue;
    const modules = Number(kit[1]);
    if (!modules || modules > 32 || !plausibleRam(modules * q.value)) continue;
    spec.modules = modules;
    spec.moduleGB = q.value;
    spec.totalGB = modules * q.value;
    found = true;
    for (const field of ['totalGB', 'modules', 'moduleGB']) prov?.set(prefix + '.' + field, 'title', 0.95);
    break;
  }
  if (spec.totalGB === undefined) {
    const ramQ = qs.find((q) => q.kind === 'capacity' && plausibleRam(q.value) && best(text, q) === 'ram');
    if (ramQ) { spec.totalGB = ramQ.value; found = true; prov?.set(prefix + '.totalGB', 'title', 0.85); }
  }

  const speed = text.match(/\b(?:ddr[45]|lpddr[45]x?)[\s-]?(\d{4,5})\b/i) ?? text.match(/\b(\d{4,5})\s*(?:mhz|mt\/?s)\b/i);
  if (speed && (found || RAM_MARKER.test(text))) {
    const v = Number(speed[1]);
    if (v >= 800 && v <= 12800) { spec.speedMTs = v; found = true; prov?.set(`${prefix}.speedMTs`, 'title', 0.85); }
  }
  const cas = qs.find((q) => q.kind === 'latency');
  if (cas && (found || RAM_MARKER.test(text))) { found = true; spec.cas = cas.value; prov?.set(prefix + '.cas', 'title', 0.9); }
  if (/\bnon[- ]?ecc\b/i.test(text)) spec.ecc = false;
  else if (/\becc\b/i.test(text)) { spec.ecc = true; found = true; }
  if (/\b(unbuffered|unregistered|udimm)\b/i.test(text)) spec.registered = false;
  else if (/\b(registered|reg\.?\s*ecc|rdimm|lrdimm)\b/i.test(text)) spec.registered = true;

  return found ? spec : undefined;
}

// ─── Storage ────────────────────────────────────────────────────────────────

const MEDIA_PATTERNS: Array<[StorageMedia, RegExp]> = [
  ['nvme', /\b(nvme|m\.?2\s*(pcie|nvme)|pcie\s*gen\s*[345]\s*ssd)\b/i],
  ['optane', /\boptane\b/i],
  ['sas', /\bsas\b/i],
  ['ssd_sata', /\b(sata\s*ssd|2\.5"?\s*ssd|ssd)\b/i],
  ['hdd', /\b(hdd|hard\s*(drive|disk)|7200\s*rpm|5400\s*rpm|festplatte)\b/i],
  ['emmc', /\bemmc\b/i],
];

export function extractStorage(text: string, qs: Quantity[], prov?: Prov, prefix = 'storage'): StorageSpec[] {
  const out: StorageSpec[] = [];
  const seen = new Set<string>();
  for (const q of qs) {
    if (q.kind !== 'capacity' || !plausibleStorage(q.value)) continue;
    if (best(text, q) !== 'storage') continue;
    // Bound the media evidence to this drive. A nearby NVMe marker should
    // never turn the HDD on the other side of a plus sign into an SSD.
    const before = text.slice(Math.max(0, q.index - 30), q.index).split(/[+,;|]/).at(-1)!;
    const after = text.slice(q.end, q.end + 30).split(/[+,;|]/)[0]!;
    const from = before.split(/\d+\s*(?:gb|mb|tb)\b/i).at(-1)!;
    const to = after.split(/\d+\s*(?:gb|mb|tb)\b/i)[0]!;
    const ctx = (from + q.raw + to).toLowerCase();
    const media = MEDIA_PATTERNS.find(([, re]) => re.test(to))?.[0]
      ?? MEDIA_PATTERNS.find(([, re]) => re.test(from))?.[0];
    const drive: StorageSpec = { capacityGB: q.value, media };
    if (/\bm\.?2\b/i.test(ctx)) drive.formFactor = 'M.2 2280';
    else if (/\b3\.5"?\b/.test(ctx)) drive.formFactor = '3.5"';
    else if (/\b2\.5"?\b/.test(ctx)) drive.formFactor = '2.5"';
    const rpm = ctx.match(/\b(5400|5900|7200|10000|15000)\s*rpm\b/i);
    if (rpm) { drive.rpm = Number(rpm[1]); drive.media ??= 'hdd'; }
    const gen = ctx.match(/\bpcie\s*(?:gen\s*)?([345])\b/i);
    if (gen) drive.interface = `PCIe ${gen[1]}.0 x4`;
    const nand = ctx.match(/\b(tlc|qlc|mlc|slc)\b/i);
    if (nand) drive.nand = nand[1]!.toUpperCase();
    if (/\b(enterprise|datacenter|data center)\b/i.test(ctx)) drive.enterprise = true;
    const key = [drive.capacityGB, media, drive.formFactor].join(':');
    const count = Number(before.match(/\b(\d{1,2})\s*[x×]\s*$/i)?.[1] ?? 1);
    if (seen.has(key) || count < 1 || count > 24) continue;
    seen.add(key);
    for (let i = 0; i < count; i++) out.push({ ...drive });
  }
  if (out.length) prov?.set(prefix, 'title', 0.85);
  return out;
}

// ─── PSU ────────────────────────────────────────────────────────────────────

export function extractPsu(text: string, qs: Quantity[], prov?: Prov, prefix = 'psu'): PsuSpec | undefined {
  const spec: PsuSpec = {};
  let found = false;

  const wattQ = qs.find(
    (q) => q.kind === 'watt' && q.value >= 150 && q.value <= 2400 &&
      distanceTo(text, q, /\b(psu|power\s*supply|netzteil|80\s*\+?\s*plus|80\+|modular|gold|bronze|platinum|titanium|alimentation)\b/i) <= 24,
  ) ?? qs.find((q) => q.kind === 'watt' && q.value >= 300 && q.value <= 1600);
  if (wattQ) { spec.watts = wattQ.value; found = true; prov?.set(`${prefix}.watts`, 'title', 0.85); }

  const eff = text.match(/\b80\s*\+?\s*(?:plus\s*)?(titanium|platinum|gold|silver|bronze|white|standard)\b/i);
  if (eff) {
    const label = eff[1]!.toLowerCase();
    spec.efficiency = (PSU_EFFICIENCY.find((e) => e.toLowerCase().endsWith(label)) ?? 'None') as PsuEfficiency;
    found = true;
    prov?.set(`${prefix}.efficiency`, 'title', 0.9);
  }
  const mod = text.match(/\b(fully?\s*modular|full\s*modular|semi[-\s]*modular|non[-\s]*modular)\b/i);
  if (mod) {
    spec.modularity = /semi/i.test(mod[1]!) ? 'Semi' : /non/i.test(mod[1]!) ? 'Non-modular' : 'Full';
    found = true;
  }
  const ff = text.match(/\b(sfx-l|sfx|tfx|flex\s*atx|atx12vo|crps)\b/i);
  if (ff) { spec.formFactor = ff[1]!.toUpperCase(); found = true; }
  if (/\batx\s*3\.\d\b/i.test(text)) { spec.atx3 = true; found = true; }
  const hpwr = text.match(/\b(\d)\s*x?\s*12vhpwr\b/i) ?? text.match(/\b12v-?2x6\b/i);
  if (hpwr) { spec.connectors12vhpwr = Number(hpwr[1] ?? 1); found = true; }

  return found ? spec : undefined;
}

// ─── Display ────────────────────────────────────────────────────────────────

export function extractDisplay(text: string, qs: Quantity[], prov?: Prov, prefix = 'display'): DisplaySpec | undefined {
  const spec: DisplaySpec = {};
  let found = false;

  const inch = qs.find((q) => q.kind === 'inch' && q.value >= 10 && q.value <= 65);
  if (inch) { spec.sizeInches = inch.value; found = true; prov?.set(`${prefix}.sizeInches`, 'title', 0.85); }

  const explicit = text.match(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/);
  if (explicit) {
    spec.width = Number(explicit[1]);
    spec.height = Number(explicit[2]);
    found = true;
  } else {
    const named = [
      [/\b(8k)\b/i, 7680, 4320], [/\b(5k)\b/i, 5120, 2880],
      [/\b(4k|uhd|2160p)\b/i, 3840, 2160], [/\b(1440p|qhd|wqhd|2k)\b/i, 2560, 1440],
      [/\b(uwqhd)\b/i, 3440, 1440], [/\b(1080p|fhd|full\s*hd)\b/i, 1920, 1080],
      [/\b(1200p|wuxga)\b/i, 1920, 1200], [/\b(720p|hd\s*ready)\b/i, 1366, 768],
    ] as const;
    for (const [re, w, h] of named) {
      if (re.test(text)) { spec.width = w; spec.height = h; found = true; break; }
    }
  }

  const hz = qs.find((q) => q.kind === 'freq' && q.value >= 50 && q.value <= 600);
  if (hz) { spec.refreshHz = hz.value; found = true; prov?.set(`${prefix}.refreshHz`, 'title', 0.9); }

  const panel = text.match(/\b(qd-?oled|oled|mini-?led|nano\s*ips|fast\s*ips|ips|va|tn)\b/i);
  if (panel) {
    spec.panel = panel[1]!.toUpperCase().replace('QD-OLED', 'QD-OLED').replace('MINILED', 'Mini-LED') as PanelType;
    found = true;
  }
  const resp = text.match(/\b(\d(?:\.\d)?)\s*ms\b/i);
  if (resp) spec.responseMs = Number(resp[1]);
  if (/\bcurved\b/i.test(text)) { spec.curved = true; found = true; }
  if (/\b(touch\s*screen|touchscreen)\b/i.test(text)) { spec.touchscreen = true; found = true; }
  const sync = text.match(/\b(g-?sync\s*(?:ultimate|compatible)?|freesync\s*(?:premium\s*pro|premium)?|adaptive\s*sync)\b/i);
  if (sync) spec.sync = sync[1]!;
  const hdr = text.match(/\b(hdr\s*\d{3,4}|hdr10\+?|dolby\s*vision)\b/i);
  if (hdr) spec.hdr = hdr[1]!.toUpperCase();

  if (spec.width && spec.height) {
    const r = RESOLUTIONS.find((x) => x.width === spec.width && x.height === spec.height);
    if (r) spec.aspect = r.width / r.height > 2.1 ? '32:9' : r.width / r.height > 1.9 ? '21:9' : '16:9';
  }
  return found ? spec : undefined;
}

// ─── Motherboard / case / cooling / network / peripherals ───────────────────

export function extractMotherboard(text: string, prov?: Prov, prefix = 'motherboard'): MotherboardSpec | undefined {
  const spec: MotherboardSpec = {};
  let found = false;

  const chipset = Object.keys(CHIPSETS).find((c) => new RegExp(`\\b${c}\\b`, 'i').test(text));
  if (chipset) {
    spec.chipset = chipset;
    spec.socket = CHIPSETS[chipset]!.socket;
    found = true;
    prov?.set(`${prefix}.chipset`, 'title', 0.9);
    prov?.set(`${prefix}.socket`, 'inferred', 0.8);
  }
  const socket = text.match(/\b(am5|am4|am3\+?|lga\s*1851|lga\s*1700|lga\s*1200|lga\s*1151|lga\s*1150|lga\s*1155|lga\s*2066|lga\s*2011-?3?|lga\s*3647|str[x]?4|swrx8|str5|sp3|sp5)\b/i);
  if (socket) { spec.socket = socket[1]!.toUpperCase().replace(/\s+/g, ''); found = true; prov?.set(`${prefix}.socket`, 'title', 0.92); }

  const ff = text.match(/\b(e-?atx|micro[\s-]?atx|m-?atx|mini[\s-]?itx|itx|ssi-?eeb|ssi-?ceb|atx)\b/i);
  if (ff) {
    const raw = ff[1]!.toLowerCase().replace(/[\s-]/g, '');
    spec.formFactor = (raw === 'eatx' ? 'E-ATX' : raw === 'microatx' || raw === 'matx' ? 'Micro-ATX'
      : raw === 'miniitx' || raw === 'itx' ? 'Mini-ITX' : raw === 'ssieeb' ? 'SSI-EEB'
      : raw === 'ssiceb' ? 'SSI-CEB' : 'ATX') as MbFormFactor;
    found = true;
  }
  const m2 = text.match(/\b(\d)\s*x?\s*m\.?2\b/i);
  if (m2) spec.m2Slots = Number(m2[1]);
  const sata = text.match(/\b(\d)\s*x?\s*sata\b/i);
  if (sata) spec.sataPorts = Number(sata[1]);
  if (/\bwi-?fi\s*[67]?\b/i.test(text)) { spec.wifi = true; found = true; }
  const lan = text.match(/\b(10\s*gbe?|2\.5\s*gbe?|1\s*gbe?|gigabit)\b/i);
  if (lan) spec.lanSpeed = lan[1]!.replace(/\s+/g, '').toUpperCase();

  return found ? spec : undefined;
}

export function extractCase(text: string, qs: Quantity[]): CaseSpec | undefined {
  const spec: CaseSpec = {};
  let found = false;
  const type = text.match(/\b(full[\s-]?tower|mid[\s-]?tower|mini[\s-]?tower|sff|htpc|open\s*frame|rack\s*mount|\d\s*u\s*rack)\b/i);
  if (type) { spec.type = type[1]!.replace(/\s+/g, ' '); found = true; }
  const gpuLen = qs.find((q) => q.kind === 'length' && q.value >= 150 && q.value <= 500 && /gpu|graphics|card\s*(length|clearance)/i.test(contextOf(text, q)));
  if (gpuLen) { spec.maxGpuMm = gpuLen.value; found = true; }
  const coolerH = qs.find((q) => q.kind === 'length' && q.value >= 40 && q.value <= 200 && /cooler|cpu\s*(height|clearance)/i.test(contextOf(text, q)));
  if (coolerH) { spec.maxCoolerMm = coolerH.value; found = true; }
  const rads = [...text.matchAll(/\b(120|140|240|280|360|420)\s*mm\s*(?:rad|radiator)\b/gi)].map((m) => `${m[1]}mm`);
  if (rads.length) { spec.radiatorSupport = [...new Set(rads)]; found = true; }
  if (/\btempered\s*glass\b/i.test(text)) found = true;
  if (/\brgb\b/i.test(text)) spec.rgb = true;
  return found ? spec : undefined;
}

export function extractCooler(text: string, qs: Quantity[]): CoolerSpec | undefined {
  const spec: CoolerSpec = {};
  let found = false;
  if (/\b(aio|all[\s-]in[\s-]one\s*(liquid|cooler)|liquid\s*cool)/i.test(text)) { spec.type = 'AIO liquid'; found = true; }
  else if (/\b(air\s*cool|tower\s*cooler|heatsink|heat\s*sink)\b/i.test(text)) { spec.type = 'Air'; found = true; }
  else if (/\b(passive|fanless)\b/i.test(text)) { spec.type = 'Passive'; found = true; }
  else if (/\blow[\s-]profile\b/i.test(text)) { spec.type = 'Low profile'; found = true; }
  const rad = text.match(/\b(120|140|240|280|360|420)\s*mm\b/i);
  if (rad && spec.type === 'AIO liquid') { spec.radiatorMm = Number(rad[1]); found = true; }
  const h = qs.find((q) => q.kind === 'length' && q.value >= 30 && q.value <= 200 && /height|tall|profile/i.test(contextOf(text, q)));
  if (h) spec.heightMm = h.value;
  const noise = text.match(/\b(\d{1,2}(?:\.\d)?)\s*db\(?a\)?\b/i);
  if (noise) spec.noiseDba = Number(noise[1]);
  if (/\brgb|argb\b/i.test(text)) spec.rgb = true;
  return found ? spec : undefined;
}

export function extractFan(text: string, qs: Quantity[]): FanSpec | undefined {
  const spec: FanSpec = {};
  let found = false;
  const size = text.match(/\b(80|92|120|140|200)\s*mm\b/i);
  if (size) { spec.sizeMm = Number(size[1]); found = true; }
  const pack = text.match(/\b(\d)\s*[\s-]*pack\b/i) ?? text.match(/\b(\d)\s*x\s*fans?\b/i);
  if (pack) { spec.packCount = Number(pack[1]); found = true; }
  const rpm = text.match(/\b(\d{3,4})\s*rpm\b/i);
  if (rpm) spec.rpmMax = Number(rpm[1]);
  const cfm = text.match(/\b(\d{1,3}(?:\.\d)?)\s*cfm\b/i);
  if (cfm) spec.cfm = Number(cfm[1]);
  const noise = text.match(/\b(\d{1,2}(?:\.\d)?)\s*db\(?a\)?\b/i);
  if (noise) spec.noiseDba = Number(noise[1]);
  if (/\bpwm\b/i.test(text)) spec.connector = 'PWM';
  if (/\b(argb|a-rgb|addressable)\b/i.test(text)) spec.rgb = true;
  return found ? spec : undefined;
}

export function extractNetwork(text: string): NetworkSpec | undefined {
  const spec: NetworkSpec = {};
  let found = false;
  const cls = text.match(/\b(nic|network\s*card|wifi\s*(?:card|adapter)|switch|router|access\s*point|transceiver|sfp\+?)\b/i);
  if (cls) { spec.class = cls[1]!.toLowerCase(); found = true; }
  const speed = text.match(/\b(100\s*gbe?|40\s*gbe?|25\s*gbe?|10\s*gbe?|2\.5\s*gbe?|1\s*gbe?|gigabit)\b/i);
  if (speed) { spec.speed = speed[1]!.replace(/\s+/g, '').toUpperCase(); found = true; }
  const ports = text.match(/\b(\d{1,2})[\s-]*port\b/i);
  if (ports) { spec.ports = Number(ports[1]); found = true; }
  const chipset = text.match(/\b(intel\s*x\d{3}|mellanox\s*connectx-?\d|broadcom\s*\w+|realtek\s*rtl\d+|aquantia)\b/i);
  if (chipset) spec.chipset = chipset[1]!;
  if (/\bpoe\b/i.test(text)) spec.poe = true;
  return found ? spec : undefined;
}

export function extractPeripheral(text: string): PeripheralSpec | undefined {
  const spec: PeripheralSpec = {};
  let found = false;
  const sw = KEY_SWITCHES.find((s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(text));
  if (sw) { spec.switchType = sw; found = true; }
  const size = KEYBOARD_SIZES.find((s) => new RegExp(`\\b${s.replace(/[%/]/g, '\\$&').replace(/\s+/g, '\\s*')}\\b`, 'i').test(text));
  if (size) { spec.size = size; found = true; }
  if (/\b(wireless|bluetooth|2\.4\s*ghz|dongle)\b/i.test(text)) { spec.wireless = true; found = true; }
  if (/\bhot[\s-]?swap(pable)?\b/i.test(text)) { spec.hotswap = true; found = true; }
  const dpi = text.match(/\b(\d{3,6})\s*dpi\b/i);
  if (dpi) { spec.dpi = Number(dpi[1]); found = true; }
  const weight = text.match(/\b(\d{2,3})\s*g(?:rams)?\b(?!\w)/i);
  if (weight && Number(weight[1]) < 250) spec.weightG = Number(weight[1]);
  const sensor = text.match(/\b(hero\s*\d+k?|pixart\s*\w+|paw\d{4}|focus\s*pro\s*\d+k)\b/i);
  if (sensor) spec.sensor = sensor[1]!;
  return found ? spec : undefined;
}

// ─── Classification ─────────────────────────────────────────────────────────

export function detectSystemType(text: string): SystemType | undefined {
  for (const [type, re] of PC_SIGNATURES) if (re.test(text)) return type;
  return undefined;
}

export function detectPartCategory(text: string): PartCategory | undefined {
  for (const [cat, re] of CATEGORY_SIGNATURES) if (re.test(text)) return cat;
  return undefined;
}

export function detectOs(text: string): OperatingSystem | undefined {
  if (/\bwindows\s*11\s*pro\b/i.test(text)) return 'Windows 11 Pro';
  if (/\bwindows\s*11\b/i.test(text)) return 'Windows 11 Home';
  if (/\bwindows\s*10\s*pro\b/i.test(text)) return 'Windows 10 Pro';
  if (/\bwindows\s*10\b/i.test(text)) return 'Windows 10 Home';
  if (/\bwindows\s*server\b/i.test(text)) return 'Windows Server';
  if (/\b(macos|mac\s*os|sonoma|ventura|monterey|sequoia)\b/i.test(text)) return 'macOS';
  if (/\b(linux|ubuntu|fedora|debian|mint|proxmox|truenas|unraid)\b/i.test(text)) return 'Linux';
  if (/\bchrome\s*os\b/i.test(text)) return 'ChromeOS';
  if (/\b(no\s*os|freedos|without\s*os|os\s*not\s*included)\b/i.test(text)) return 'FreeDOS / none';
  return undefined;
}

export function detectFaults(text: string): FaultTypeId[] {
  return FAULT_TYPES.filter((f) => f.re.test(text)).map((f) => f.id);
}

export function detectIncludes(text: string): PcIncludeId[] {
  return PC_INCLUDES.filter((i) => i.re.test(text)).map((i) => i.id);
}

export function detectFlags(text: string): ListingFlagId[] {
  return LISTING_FLAG_PATTERNS.filter((f) => f.re.test(text)).map((f) => f.id);
}

// ─── Top-level extraction ───────────────────────────────────────────────────

/** Rough whole-system performance index. Replaced by real data in v2. */
function computePerfIndex(cpu?: CpuSpec, gpu?: GpuSpec, memory?: MemorySpec): number | undefined {
  if (!cpu?.tier && !gpu?.tier) return undefined;
  const g = gpu?.integrated ? 4 : (gpu?.tier ?? 0);
  const c = cpu?.tier ?? 0;
  const ramBonus = memory?.totalGB ? Math.min(1, memory.totalGB / 32) * 4 : 0;
  return Math.round(g * 0.62 + c * 0.33 + ramBonus);
}

function textOf(input: ExtractInput): string {
  return foldText([input.title, input.description ?? ''].join('  ')).slice(0, 4000);
}

/** Structured provider attributes are trusted over anything parsed from text. */
function applyStructured(
  structured: ExtractInput['structured'],
  prov: Prov,
  apply: (key: string, value: string) => string | null,
): void {
  if (!structured) return;
  for (const [k, v] of Object.entries(structured)) {
    if (v === undefined || v === null || v === '') continue;
    const path = apply(k.toLowerCase().trim(), String(v));
    if (path) prov.set(path, 'structured', 0.98);
  }
}

/** Apply only fields actually supplied. In particular, a structured size
 * that conflicts with a guessed layout invalidates that guessed layout. */
function structuredMemory(specs: PcSpecs | PartSpecs, key: string, value: string, prov: Prov): void {
  if (/module count|number of (?:sticks|modules)/.test(key)) {
    const count = Number(value);
    if (!Number.isInteger(count) || count < 1 || count > 32) return;
    const total = specs.memory?.totalGB;
    specs.memory = { ...specs.memory, modules: count, moduleGB: total && plausibleRam(total / count) ? total / count : undefined };
    prov.set('memory.modules', 'structured', 0.98);
    delete prov.map['memory.moduleGB'];
    return;
  }
  const normalized = /^\d+$/.test(value) && /speed/.test(key) ? value + ' MT/s'
    : /^\d+$/.test(value) && /latency/.test(key) ? 'CL' + value : value;
  const context = 'RAM ' + normalized;
  const parsed = extractMemory(context, scanQuantities(context));
  if (!parsed) return;
  const m = { ...specs.memory, ...parsed };
  if (m.modules && m.totalGB && m.moduleGB && m.modules * m.moduleGB !== m.totalGB) {
    delete m.modules;
    delete m.moduleGB;
    delete prov.map['memory.modules'];
    delete prov.map['memory.moduleGB'];
  }
  specs.memory = m;
  for (const field of Object.keys(parsed)) prov.set('memory.' + field, 'structured', 0.98);
}

export function extractPcSpecs(input: ExtractInput): ExtractResult<PcSpecs> {
  const text = textOf(input);
  const qs = scanQuantities(text);
  const prov = new Prov();

  const cpu = extractCpu(text, prov);
  const gpu = extractGpu(text, qs, prov);
  const memory = extractMemory(text, qs, prov);
  const storage = extractStorage(text, qs, prov);
  const psu = extractPsu(text, qs, prov);
  const motherboard = extractMotherboard(text, prov);
  const display = extractDisplay(text, qs, prov);
  const brand = findBrand(input.title, 'pc');
  const systemType = input.systemType ?? detectSystemType(text);

  const specs: PcSpecs = {
    kind: 'pc',
    systemType,
    brand: brand?.name,
    cpu,
    gpu,
    memory,
    storage: storage.length ? storage : undefined,
    storageTotalGB: storage.length ? storage.reduce((a, d) => a + d.capacityGB, 0) : undefined,
    psu,
    motherboard,
    display,
    os: detectOs(text),
    includes: detectIncludes(text),
    faults: detectFaults(text),
  };

  applyStructured(input.structured, prov, (k, v) => {
    if (/processor|cpu/.test(k)) {
      const parsed = extractCpu(v);
      if (!parsed) return null;
      specs.cpu = parsed;
      return 'cpu.model';
    }
    if (/graphic|gpu|video\s*card/.test(k)) {
      const parsed = extractGpu(v, scanQuantities(v));
      if (!parsed) return null;
      specs.gpu = parsed;
      return 'gpu.model';
    }
    if (/\b(?:ram|memory|module count)\b/.test(k)) { structuredMemory(specs, k, v, prov); return null; }
    if (/storage|hard\s*drive|ssd|hdd/.test(k)) {
      const field = k + ' ' + v;
      const drives = extractStorage(field, scanQuantities(field));
      if (!drives.length) return null;
      specs.storage = drives;
      specs.storageTotalGB = drives.reduce((a, d) => a + d.capacityGB, 0);
      return 'storage';
    }
    if (/operating\s*system|\bos\b/.test(k)) {
      const os = detectOs(v);
      if (!os) return null;
      specs.os = os;
      return 'os';
    }
    if (/brand|manufacturer/.test(k)) { specs.brand = findBrand(v, 'pc')?.name ?? v; return 'brand'; }
    if (/form\s*factor|type/.test(k)) {
      const system = detectSystemType(v);
      if (!system) return null;
      specs.systemType = system;
      return 'systemType';
    }
    return null;
  });

  specs.perfIndex = computePerfIndex(specs.cpu, specs.gpu, specs.memory);
  if (specs.systemType) prov.set('systemType', input.systemType ? 'structured' : 'title', input.systemType ? 0.95 : 0.75);
  if (specs.brand) prov.set('brand', 'title', 0.8);

  return { specs, provenance: prov.map, flags: detectFlags(text) };
}

export function extractPartSpecs(input: ExtractInput): ExtractResult<PartSpecs> {
  const text = textOf(input);
  const qs = scanQuantities(text);
  const prov = new Prov();
  const category = input.category ?? detectPartCategory(text);
  const brand = findBrand(input.title, 'part');

  const specs: PartSpecs = { kind: 'part', category, brand: brand?.name };

  switch (category) {
    case 'cpu': specs.cpu = extractCpu(text, prov); specs.perfIndex = specs.cpu?.tier; break;
    case 'gpu': specs.gpu = extractGpu(text, qs, prov); specs.perfIndex = specs.gpu?.tier; break;
    case 'motherboard': specs.motherboard = extractMotherboard(text, prov); break;
    case 'memory': specs.memory = extractMemory(text, qs, prov); break;
    case 'storage':
    case 'external_storage': specs.storage = extractStorage(text, qs, prov)[0]; break;
    case 'psu': specs.psu = extractPsu(text, qs, prov); break;
    case 'case': specs.case = extractCase(text, qs); break;
    case 'cpu_cooler': specs.cooler = extractCooler(text, qs); break;
    case 'case_fan': specs.fan = extractFan(text, qs); break;
    case 'monitor': specs.display = extractDisplay(text, qs, prov); break;
    case 'networking': specs.network = extractNetwork(text); break;
    case 'keyboard':
    case 'mouse':
    case 'headset':
    case 'microphone':
    case 'webcam':
    case 'speakers': specs.peripheral = extractPeripheral(text); break;
    default:
      // Unknown category: try everything cheap and keep whatever sticks.
      specs.cpu = extractCpu(text, prov);
      specs.gpu = extractGpu(text, qs, prov);
      specs.memory = extractMemory(text, qs, prov);
      specs.storage = extractStorage(text, qs, prov)[0];
      break;
  }

  // Only accept explicitly labeled part numbers. A speed such as DDR5-4800
  // and a chipset such as X870-E are not product identities.
  const mpn = input.title.match(/\b(?:mpn|p\/n|part number)\s*[:#-]?\s*([a-z0-9][a-z0-9._/-]{3,})/i);
  if (mpn) { specs.mpn = mpn[1]; prov.set('mpn', 'title', 0.9); }

  const qty = text.match(/\b(?:lot\s*of|qty|quantity|pack\s*of|\b)(\d{1,3})\s*(?:x|pcs?|pieces|units)\b/i);
  if (qty) specs.quantity = Number(qty[1]);

  applyStructured(input.structured, prov, (k, v) => {
    if (/brand|manufacturer/.test(k)) { specs.brand = findBrand(v, 'part')?.name ?? v; return 'brand'; }
    if (/mpn|part\s*number/.test(k)) { specs.mpn = v; return 'mpn'; }
    if (/model/.test(k)) { specs.model = v; return 'model'; }
    if (/chipset|gpu/.test(k) && category === 'gpu') {
      const parsed = extractGpu(v, scanQuantities(v));
      if (!parsed) return null;
      specs.gpu = parsed;
      return 'gpu.model';
    }
    if (category === 'memory' && /\b(memory|size|capacity|speed|form factor|module count|number of modules|number of sticks|ram|latency|type|kit)\b/.test(k)) {
      structuredMemory(specs, k, v, prov);
      return null;
    }
    if (/capacity|size/.test(k) && (category === 'storage' || category === 'external_storage')) {
      const q = scanQuantities(v).find((x) => x.kind === 'capacity' && plausibleStorage(x.value));
      if (!q) return null;
      specs.storage = { ...specs.storage, capacityGB: q.value };
      return 'storage.capacityGB';
    }
    return null;
  });

  if (specs.brand) prov.set('brand', 'title', 0.8);
  if (category) prov.set('category', input.category ? 'structured' : 'title', input.category ? 0.98 : 0.7);

  return { specs, provenance: prov.map, flags: detectFlags(text) };
}

export function extractSpecs(
  kind: 'pc' | 'part',
  input: ExtractInput,
): ExtractResult<PcSpecs> | ExtractResult<PartSpecs> {
  return kind === 'pc' ? extractPcSpecs(input) : extractPartSpecs(input);
}

export { cleanTitle };
