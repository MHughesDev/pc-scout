export { assessInstallation, type PowerPlan, type CoolingLayout } from './power.js';
import type { Listing } from '../types/listing.js';
import type { PartCategory } from '../taxonomy/categories.js';
import { productField, rules } from './rules.js';
import type { CompatibilityTarget, Rule, Value } from './rules.js';

export type { CompatibilityTarget } from './rules.js';
export { displayPath, type DisplayLayout, type DisplayHop, type SignalMode } from './display-path.js';
export type CompatibilityStatus = 'compatible' | 'incompatible' | 'unknown';

/** Structurally compatible with an attestation returned by PC-12. */
export interface CompatibilityField {
  field: string;
  value: Value;
  source: string;
  verifiedMs: number;
  license: string;
  confidence: number;
  conflict?: boolean;
  review?: { decision: number; edition: string; section: string; qualifier: string; unit: string };
}

export interface CompatibilityCheck {
  id: string;
  label: string;
  status: CompatibilityStatus;
  reason: string;
  fields: string[];
  evidence: CompatibilityField[];
}

export interface CompatibilityReport {
  category: PartCategory;
  status: CompatibilityStatus;
  checks: CompatibilityCheck[];
}

function checksFor(category: PartCategory): Rule[] {
  return Object.hasOwn(rules, category) ? rules[category]! : [];
}

function definitions(category: PartCategory) {
  const fields = new Map<string, Rule['inputs'][number]>();
  for (const rule of checksFor(category)) {
    if (rule.when) fields.set(rule.when.input.field, rule.when.input);
    for (const input of rule.inputs) fields.set(input.field, input);
  }
  if (category === 'memory') {
    for (const mode of ['xmp', 'expo']) {
      const field = 'memory.' + mode;
      fields.set(field, { field, label: mode.toUpperCase(), kind: 'boolean' });
    }
  }
  return fields;
}

/** Only the other side of the comparison is editable in a listing form. */
export function compatibilityTargets(category: PartCategory): CompatibilityTarget[] {
  return [...definitions(category).values()]
    .filter(input => !productField(category, input.field))
    .map(({ field, kind, label, unit, options, count, zero }) => ({
      field, label, kind, count, zero, ...(unit && { unit }), ...(options && { options: [...options] }),
    }));
}

function attributable(row: CompatibilityField, host: boolean): boolean {
  if (!Number.isSafeInteger(row.verifiedMs) || row.verifiedMs <= 0 || row.verifiedMs > 8.64e15 ||
      !(typeof row.confidence === 'number' && row.confidence > 0 && row.confidence <= 1) ||
      typeof row.license !== 'string' || !row.license.trim() || typeof row.source !== 'string') return false;
  if (row.source === 'user') return host;
  if (row.source.startsWith('listing:')) return row.source.length > 8;
  try {
    const url = new URL(row.source);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function normalized(input: Rule['inputs'][number], value: Value): Value | undefined {
  if (input.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
        (!input.zero && !value) || (input.count && !Number.isSafeInteger(value))) return;
    if (input.count && value > 128 && !['webcam.width', 'webcam.height', 'system.cameraWidth', 'system.cameraHeight',
      'system.devices', 'os_software.devices', 'laptop_parts.pins', 'system.pins'].includes(input.field)) return;
    if (input.field.endsWith('.pcieLanes') && ![0, 1, 2, 4, 8, 16, 32].includes(value)) return;
    if (input.field === 'memory.modules' && value > 32) return;
    if (input.unit === 'V' && (value > 5 || value < 0.1)) return;
    if (input.unit === 'MT/s' && (value < 100 || value > 40000 || !Number.isSafeInteger(value))) return;
    return value;
  }
  if (input.kind === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (typeof value !== 'string') return;
  let atom = value.trim().toUpperCase().replace(/\s+/g, ' ');
  if (input.field.endsWith('.socket')) atom = atom.replace(/^LGA[ -]/, 'LGA');
  if (!atom || atom.length > 256 ||
      /^(?:UNKNOWN|UNSPECIFIED|TBA|VARIES|UNSURE|N[./]?A\.?|TBD|TBC|NOT (?:KNOWN|SPECIFIED|AVAILABLE|APPLICABLE)|DOES NOT APPLY|NONE|NULL|UNDEFINED|[-?]+)$/.test(atom)) return;
  if (input.options && !input.options.some(option => option.toUpperCase() === atom)) return;
  return atom;
}

function unresolved(id: string, label: string, reason: string): CompatibilityCheck {
  return { id, label, status: 'unknown', reason, fields: [], evidence: [] };
}

/**
 * One candidate and one selected installation. The caller scopes catalog
 * evidence to the chosen products and loads every page. Contradictory and
 * malformed evidence never turns into a passing constraint.
 */
export function assessCompatibility(category: PartCategory, fields: readonly CompatibilityField[]): CompatibilityReport {
  const inputs = definitions(category);
  const rows = new Map<string, CompatibilityField[]>();
  for (const row of fields) {
    if (!inputs.has(row.field)) continue;
    if (!rows.has(row.field)) rows.set(row.field, []);
    rows.get(row.field)!.push(row);
  }
  const values = new Map<string, Value>();
  const conflicts = new Set<string>();
  for (const [field, evidence] of rows) {
    const distinct = new Set(evidence.map(row => normalized(inputs.get(field)!, row.value)));
    if (evidence.some(row => row.conflict) || distinct.size > 1) conflicts.add(field);
    const [value] = distinct;
    if (!conflicts.has(field) && value !== undefined &&
        evidence.every(row => attributable(row, !productField(category, field)))) values.set(field, value);
  }

  const checks: CompatibilityCheck[] = [];
  // An explicit denial must be reconciled before treating a profile list
  // as evidence of support, even if the list and the host otherwise agree.
  if (category === 'memory') {
    for (const mode of ['xmp', 'expo']) {
      const field = 'memory.' + mode;
      if (!String(values.get('memory.profile')).includes(mode.toUpperCase()) ||
          !rows.has(field) || values.get(field) === true) continue;
      const check = unresolved('profile-' + mode, 'Conflicting profile evidence', 'Reconcile ' + field + ' with the advertised profile.');
      check.fields = ['memory.profile', field];
      check.evidence = check.fields.flatMap(k => rows.get(k) ?? []);
      checks.push(check);
    }
  }
  for (const rule of checksFor(category)) {
    const { id, label, when } = rule;
    const trigger = when && values.get(when.input.field);
    if (when && trigger !== undefined && !when.applies(trigger)) continue;
    const required = when ? [when.input, ...rule.inputs] : rule.inputs;
    const paths = required.map(input => input.field);
    const missing = paths.filter(field => !values.has(field));
    const check = unresolved(id, label, rule.note ?? 'Needs additional evidence.');
    check.fields = paths;
    check.evidence = paths.flatMap(path => rows.get(path) ?? []);
    if (missing.length) {
      check.reason = missing.map(field => (conflicts.has(field) ? 'Conflicting ' : 'Unverified ') + field).join(', ');
    } else {
      const result = rule.evaluate(...rule.inputs.map(input => values.get(input.field)!));
      if (result !== undefined) {
        check.status = result ? 'compatible' : 'incompatible';
        check.reason = (result ? 'Meets requirement. ' : 'Does not meet requirement. ') +
          rule.inputs.map(input => input.label + ' ' + values.get(input.field) +
            (input.unit ? ' ' + input.unit : '')).join(', ');
      }
    }
    checks.push(check);
  }
  if (!checks.length) checks.push(unresolved('scope', 'No supported checks', 'Review this category manually.'));
  const status = checks.some(check => check.status === 'incompatible') ? 'incompatible'
    : checks.every(check => check.status === 'compatible') ? 'compatible' : 'unknown';
  return { category, status, checks };
}

/** Provider data can establish candidate facts. A target cannot supply them. */
export function assessListingCompatibility(
  listing: Pick<Listing, 'specs' | 'category' | 'provenance' | 'id' | 'fetchedAt'>,
  targetFields: readonly CompatibilityField[],
): CompatibilityReport {
  const specs = listing.specs;
  const category = specs.kind === 'part' ? specs.category ?? listing.category ?? 'other' : 'other';
  const fields = targetFields.filter(row => !productField(category, row.field));
  if (specs.kind === 'part' && listing.fetchedAt) {
    const attributes = new Map(Object.entries(specs.attributes ?? {}));
    for (const field of definitions(category).keys()) {
      const provenance = listing.provenance?.[field];
      if (!productField(category, field) || specs.attributeConflicts?.includes(field) || provenance?.source !== 'structured') continue;
      const [prefix, name] = field.split('.');
      const block = specs[prefix as keyof typeof specs];
      const nested = block && typeof block === 'object' && name && Object.hasOwn(block, name)
        ? (block as Record<string, unknown>)[name] : undefined;
      const values = new Set([attributes.get(field), nested]);
      for (const value of values) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          fields.push({ field, value, source: 'listing:' + listing.id, license: 'provider-supplied',
            verifiedMs: Date.parse(listing.fetchedAt), confidence: provenance.confidence });
        }
      }
    }
  }
  const report = assessCompatibility(category, fields);
  const evidence = listing.provenance?.category;
  if (specs.kind === 'part' && (evidence?.source !== 'structured' ||
      !(evidence.confidence > 0 && evidence.confidence <= 1) ||
      (specs.category && listing.category && specs.category !== listing.category))) {
    report.checks.push(unresolved('category', 'Part category', 'The provider must confirm the category.'));
    report.status = 'unknown';
  }
  return report;
}

export * from './slots.js';
