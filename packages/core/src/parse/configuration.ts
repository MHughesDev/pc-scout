import type { ExtractInput } from './specs.js';
import type { PcSpecs } from '../types/listing.js';

export const roles = ['cpu', 'integratedGpu', 'discreteGpu', 'memory', 'storage', 'motherboard', 'psu', 'display'] as const;
export type Role = (typeof roles)[number];
export interface ComponentState {
  state: 'configured' | 'absent' | 'optional' | 'unknown' | 'disputed';
  installed: string[];
  options: string[];
  source?: 'structured' | 'title' | 'description';
}
export type Configuration = Partial<Record<Role, ComponentState>>;
const excluded: Partial<Record<Role, RegExp>> = {
  memory: /\b(?:(?:no|without|missing) (?:installed )?(?:ram|memory)|(?:ram|memory) (?:excluded|removed|not included))\b/i,
  storage: /\b(?:(?:no|without|missing) (?:storage|drives)|(?:storage|all drives) (?:removed|not included))\b/i,
  cpu: /\b(?:no cpu|cpu (?:removed|not included))\b/i,
  discreteGpu: /\b(?:no (?:dedicated|discrete) (?:gpu|graphics)|graphics card removed)\b/i,
};
const option: Partial<Record<Role, RegExp>> = {
  memory: /\b(?:optional|up to|supports?)\s+\d+\s*GB\s*(?:DDR\d\s*)?(?:RAM|memory)\b/i,
  storage: /\b(?:optional|up to|supports?)\s+\d+\s*[GT]B\s*(?:storage|SSD|HDD)\b/i,
  discreteGpu: /\boptional (?:discrete |dedicated )?(?:graphics|GPU|RTX|GeForce)\b/i,
};

export function configurations(input: ExtractInput): Configuration {
  const entries = Object.entries(input.structured ?? {}).slice(0, 256);
  const result: Configuration = {};
  for (const role of roles) {
    const installed: string[] = [], options: string[] = [];
    let source: ComponentState['source'];
    let absent = false, invalid = false;
    const slots = new Map<string, string>();
    for (const [key, value] of entries) {
      const match = /^(configured|optional|absent)\.([a-z]+)(?:\.([1-9]|1[0-6]))?$/i.exec(key);
      if (!match || match[2]!.toLowerCase() !== role.toLowerCase()) continue;
      source = 'structured';
      const field = match[1]!.toLowerCase();
      if (field === 'absent') { if (value === true) absent = true; else if (value !== false) invalid = true; continue; }
      if (typeof value !== 'string' || !/^[\p{L}\p{N} .+#()_/-]{1,96}$/u.test(value) ||
          !value.trim() || /^(?:unknown|none|n\/a|null|optional|not included)$/i.test(value.trim())) { invalid = true; continue; }
      const name = value.trim();
      const slot = field + (match[3] ?? '1');
      if (slots.has(slot)) { if (slots.get(slot) !== name) invalid = true; continue; }
      slots.set(slot, name);
    }
    for (const [field, name] of [...slots].sort()) (field.startsWith('optional') ? options : installed).push(name);
    const title = input.title.slice(0,1000), description = input.description?.slice(0,4000) ?? '';
    if (excluded[role]?.test(title) || excluded[role]?.test(description)) {
      absent = true;
      source ??= excluded[role]?.test(title) ? 'title' : 'description';
    }
    const optional = option[role]?.test(title) || option[role]?.test(description);
    if (optional) source ??= option[role]?.test(title) ? 'title' : 'description';
    if (!source || !(absent || installed.length || options.length || optional || invalid)) continue;
    const state = invalid || (absent && installed.length) ? 'disputed' : absent ? 'absent' :
      installed.length ? 'configured' : 'optional';
    result[role] = { state, installed, options, source };
  }
  return result;
}

export function applyConfiguration(specs: PcSpecs, input: ExtractInput) {
  const config = configurations(input);
  if (!Object.keys(config).length) return;
  specs.configuration = config;
  for (const field of ['memory', 'storage', 'cpu', 'motherboard', 'psu', 'display'] as const) {
    if (!config[field] || config[field]!.state === 'configured') continue;
    delete specs[field];
    if (field === 'storage') delete specs.storageTotalGB;
  }
  if (config.discreteGpu && config.discreteGpu.state !== 'configured' && !specs.gpu?.integrated) delete specs.gpu;
}
