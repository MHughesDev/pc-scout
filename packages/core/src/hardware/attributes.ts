import type { PartCategory } from '../taxonomy/categories.js';
import type { PartSpecs, SpecProvenance } from '../types/listing.js';
import type { ExtractInput } from '../parse/specs.js';
import { internal } from './internal.js';
import { peripherals } from './peripherals.js';
import type { HardwareField, AttributeValue } from './schema.js';

export const HARDWARE_PARSER_VERSION = 'pc-47.1';
const groups = { ...internal, ...peripherals } satisfies Record<PartCategory, Record<string, HardwareField>>;

const identity = {
  'product.brand': { kind: 'text', label: 'Manufacturer', aliases: ['brand', 'manufacturer'], read: () => undefined },
  'product.model': { kind: 'text', label: 'Model number', aliases: ['model', 'model number'],
    read: (t: string) => t.match(/\bmodel(?:\s+(?:no\.?|number))?\s*[:#]\s*((?=[a-z0-9._/-]*\d)[a-z0-9][a-z0-9._/-]{2,63})(?=\s*(?:[,;|]|$))/i)?.[1] },
  'product.mpn': { kind: 'text', label: 'Manufacturer part number', aliases: ['mpn', 'manufacturer part number', 'part number', 'p/n'],
    read: (t: string) => t.match(/\b(?:mpn|p\/n|part number)\s*[:#-]?\s*([a-z0-9][a-z0-9._/-]{3,63})\b/i)?.[1] },
  // Only explicit package evidence, never stock or modules per RAM kit.
  'product.packSize': { kind: 'number', unit: '', min: 1, max: 999999, label: 'Items per pack',
    aliases: ['pack size', 'units per pack', 'package quantity', 'items per package'],
    parse: (v: string) => /^[1-9]\d{0,5}$/.test(v) ? Number(v) : undefined,
    read: (t: string) => {
      const pack = t.match(/\bpack\s+of\s+([1-9]\d{0,5})\b(?![.,]\d|\s*[x×]\s*\d|\s*[gt]b\b)|\b([1-9]\d{0,5})[ -]pack\b/i);
      return pack ? Number(pack[1] ?? pack[2]) : undefined;
    } },
  'product.revision': { kind: 'text', label: 'Hardware revision', aliases: ['revision', 'rev', 'hardware revision'],
    read: (t: string) => t.match(/\brev(?:ision)?[.:\s-]+([a-z0-9]+(?:\.[a-z0-9]+)*)\b/i)?.[1] },
} as const satisfies Record<string, HardwareField>;

export type AttributeKey<C extends PartCategory = PartCategory> = keyof typeof identity |
  (C extends PartCategory ? keyof (typeof groups)[C] & string : never);
export type HardwareAttributes = Partial<Record<AttributeKey, AttributeValue>> & Record<string, AttributeValue | undefined>;

const schema = new Map<PartCategory, Record<string, HardwareField>>(
  (Object.keys(groups) as PartCategory[]).map(category => [category, { ...identity, ...groups[category] }]),
);
export function hardwareFields(category: PartCategory): Readonly<Record<string, HardwareField>> {
  return schema.get(category) ?? {};
}

const token = (s: string) => s.toLowerCase().replace(/[\s_.-]/g, '');
const missing = /^(?:unknown|unspecified|n\/?a|not (?:applicable|available|specified|known)|none|does not apply|varies|undefined|null|[-?]+)$/i;
function valid(f: HardwareField, value: unknown): AttributeValue | undefined {
  if (f.kind === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (f.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        value < (f.min ?? Number.MIN_VALUE) || value > (f.max ?? 1e9)) return;
    if (f.unit === '' && !Number.isSafeInteger(value)) return;
    return value;
  }
  if (typeof value !== 'string') return;
  const s = value.trim();
  if (!s || s.length > 96 || missing.test(s) || /[\u0000-\u001f<>@]|:\/\//.test(s)) return;
  return f.options ? f.options.find(v => v.toLowerCase() === s.toLowerCase()) : s;
}

function structuredValue(f: HardwareField, raw: AttributeValue, ambiguousKey: boolean) {
  const value = String(raw).trim();
  if (!value || value.length > 256 || missing.test(value)) return;
  if (!ambiguousKey) {
    if (f.kind === 'boolean') {
      if (/^(yes|true|1|enabled|supported)$/i.test(value)) return true;
      if (/^(no|false|0|disabled|unsupported|not supported)$/i.test(value)) return false;
    }
    if (f.kind === 'number') {
      if (f.unit === 'GB' && /\d[.,]\d{3}(?:\D|$)/.test(value)) return;
      const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(value);
      if (m && (!m[2] || (f.unit && m[2].toLowerCase() === f.unit.toLowerCase()))) {
        return valid(f, Number(m[1]!.replace(',', '.')));
      }
      if (/^[-+]|^\d+\s*[-–]\s*\d/.test(value)) return;
    }
  }
  if (f.parse) return valid(f, f.parse(value));
  const parsed = valid(f, f.read(value));
  if (parsed !== undefined) return parsed;
  if (f.kind === 'text' && (f.options || !ambiguousKey)) return valid(f, raw);
  return undefined;
}

// Map aliases once per category. A shared label (e.g. "interface") must
// provide its own units or markers, never satisfy several scalar fields.
const aliases = new Map<PartCategory, Map<string, Set<string>>>();
function aliasIndex(category: PartCategory) {
  let index = aliases.get(category);
  if (index) return index;
  index = new Map<string, Set<string>>();
  for (const [path, f] of Object.entries(hardwareFields(category))) {
    for (const alias of [path, f.label, ...(f.aliases ?? [])]) {
      const key = token(alias);
      if (!index.has(key)) index.set(key, new Set());
      index.get(key)!.add(path);
    }
  }
  aliases.set(category, index);
  return index;
}

type Values = Record<string, AttributeValue | undefined>;
function reconcileKit(a: Values, p: SpecProvenance, conflicts: Set<string>) {
  const keys = ['memory.modules', 'memory.moduleGB', 'memory.totalGB'];
  const [n, each, total] = keys.map(k => Number(a[k]));
  if (!n || !each || !total || n * each === total) return;
  const supplied = keys.filter(k => p[k]?.source === 'structured');
  for (const key of keys) {
    if (supplied.length < 3 && supplied.includes(key)) continue;
    conflicts.add(key);
    delete a[key];
    delete p[key];
  }
}

/** Keep established query paths usable without turning absent attributes
 * into table defaults or writing unrecognized provider keys into objects. */
function project(specs: PartSpecs, a: Values, conflicts: Set<string>, provenance: SpecProvenance) {
  const fields = specs.category && hardwareFields(specs.category);
  const prefixes = ['cpu', 'gpu', 'motherboard', 'memory', 'storage', 'psu', 'case', 'cooler', 'fan', 'display', 'network', 'peripheral'] as const;
  for (const prefix of prefixes) {
    if (prefix === 'storage' && a['storage.capacityGB'] === undefined && !specs.storage) continue;
    const next = { ...specs[prefix] } as Record<string, unknown>;
    // Never resurrect a rejected scalar from a first-match legacy reader.
    for (const name of Object.keys(next)) {
      const path = prefix + '.' + name;
      if (a[path] !== undefined || !fields || !Object.hasOwn(fields, path)) continue;
      if (name === 'brand' && next.model && a[prefix + '.model']) {
        provenance[path] = { source: 'inferred', confidence: 0.7 };
      } else {
        delete next[name];
        delete provenance[path];
      }
    }
    for (const [path, value] of Object.entries(a)) {
      if (path.startsWith(prefix + '.')) next[path.slice(prefix.length + 1)] = value;
    }
    for (const path of conflicts) if (path.startsWith(prefix + '.')) delete next[path.slice(prefix.length + 1)];
    if (prefix === 'storage' && next.capacityGB === undefined) { delete specs.storage; continue; }
    if (Object.keys(next).length) Object.assign(specs, { [prefix]: next });
    else delete specs[prefix];
  }
  if (specs.case) {
    if (a['case.motherboardFormFactor']) specs.case.supportedFormFactors = [a['case.motherboardFormFactor'] as NonNullable<typeof specs.case.supportedFormFactors>[number]];
    if (a['case.radiatorMm']) specs.case.radiatorSupport = [a['case.radiatorMm'] + 'mm'];
  }
  if (specs.cooler && a['cooler.socket']) specs.cooler.sockets = [String(a['cooler.socket'])];
  for (const key of ['brand', 'model', 'mpn'] as const) {
    const value = a['product.' + key];
    if (typeof value === 'string') specs[key] = value;
    else if (conflicts.has('product.' + key)) delete specs[key];
  }
}

// Keep only recognized field paths, never source names, values or rejected input.
// This side channel leaves search DTOs and equality/grouping semantics unchanged.
export interface StructuredSupply {
  version: 1;
  supplied: string[];
  extracted: string[];
  ambiguous: string[];
  clipped: boolean;
}
const supplyEvidence = new WeakMap<PartSpecs, StructuredSupply>();
export function structuredSupply(specs: PartSpecs) {
  return supplyEvidence.get(specs);
}

export function attachAttributes(input: ExtractInput, specs: PartSpecs, provenance: SpecProvenance) {
  const category = specs.category ?? 'other';
  const fields: Readonly<Record<string, HardwareField>> = specs.category ? hardwareFields(category) : identity;
  const index = aliasIndex(category);
  const values: Values = {};
  const conflicts = new Set<string>();
  const structured = new Map<string, Set<AttributeValue>>();
  const inputs = Object.entries(input.structured ?? {});
  const supplied = new Set<string>(), ambiguous = new Set<string>();
  for (const [name, raw] of inputs.slice(0, 256)) {
    if (raw == null || name.length > 100) continue;
    const matches = index.get(token(name));
    if (!matches) continue;
    for (const path of matches) {
      if (!Object.hasOwn(fields, path)) continue;
      const result = structuredValue(fields[path]!, raw,
        matches.size > 1 && token(name) !== token(path) && !['model', 'revision', 'packsize'].includes(token(name)));
      if (result !== undefined || matches.size === 1 || token(name) === token(path)) supplied.add(path);
      else ambiguous.add(path);
      if (result === undefined) continue;
      if (!structured.has(path)) structured.set(path, new Set());
      structured.get(path)!.add(result);
    }
  }
  const title = input.title.slice(0, 1000);
  const description = input.description?.slice(0, 4000);
  for (const [path, f] of Object.entries(fields)) {
    const primary = structured.get(path);
    const fromTitle = path === 'product.brand' ? specs.brand : valid(f, f.read(title));
    const body = description && path !== 'product.brand' ? valid(f, f.read(description)) : undefined;
    const differs = fromTitle !== undefined && body !== undefined &&
      String(fromTitle).toLowerCase() !== String(body).toLowerCase();
    if ((primary?.size ?? 0) > 1 || (!primary && differs)) {
      conflicts.add(path);
      delete provenance[path];
      continue;
    }
    const value = primary ? [...primary][0] : fromTitle ?? body;
    if (value === undefined) continue;
    values[path] = value;
    provenance[path] = primary ? { source: 'structured', confidence: 0.98 }
      : fromTitle !== undefined ? { source: 'title', confidence: 0.9 }
      : { source: 'description', confidence: 0.75 };
    if (path.startsWith('product.')) provenance[path.slice(8)] = provenance[path]!;
  }
  if (specs.category === 'memory') reconcileKit(values, provenance, conflicts);
  if (specs.category === 'memory') {
    for (const mode of ['expo', 'xmp']) {
      if (String(values['memory.profile']).includes(mode.toUpperCase()) && values['memory.' + mode] === false) {
        conflicts.add('memory.profile');
        delete values['memory.profile'];
        delete provenance['memory.profile'];
      }
    }
  }
  project(specs, values, conflicts, provenance);
  specs.attributes = values;
  specs.attributeVersion = HARDWARE_PARSER_VERSION;
  if (specs.category) supplyEvidence.set(specs, {
    version: 1, supplied: [...supplied], ambiguous: [...ambiguous].filter(key => !supplied.has(key)),
    extracted: [...supplied].filter(key => values[key] !== undefined && provenance[key]?.source === 'structured'),
    clipped: inputs.length > 256,
  });
  if (conflicts.size) specs.attributeConflicts = [...conflicts];
}
