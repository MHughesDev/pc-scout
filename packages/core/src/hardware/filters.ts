import type { Listing } from '../types/listing.js';
import type { PartQuery } from '../types/query.js';
import type { PartCategory } from '../taxonomy/categories.js';
import { hardwareFields, type AttributeKey } from './attributes.js';
import type { AttributeValue, HardwareField } from './schema.js';

export interface NumericBounds { min?: number; max?: number }
/** A null predicate asks for missing or unresolved evidence. Omission imposes no constraint. */
export type AttributeFilter = AttributeValue | NumericBounds | null;
export type AttributeFilters<C extends PartCategory = PartCategory> = Partial<Record<AttributeKey<C>, AttributeFilter>>;

function inBounds(value: unknown, field: HardwareField): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= (field.min ?? 0)
    && value <= (field.max ?? 1e9) && (field.unit !== '' || Number.isSafeInteger(value));
}

function matchesShape(f: HardwareField, value: unknown): boolean {
  if (value === null) return true;
  if (f.kind === 'boolean') return typeof value === 'boolean';
  if (f.kind === 'text') {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 96 &&
      !/[\p{Cc}<>]|:\/\//u.test(value) &&
      (!f.options || f.options.some(s => s.toLowerCase() === value.trim().toLowerCase()));
  }
  if (typeof value === 'number') return inBounds(value, f);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  const { min, max } = value as NumericBounds;
  return entries.length > 0 && entries.every(([k, v]) => (k === 'min' || k === 'max') && inBounds(v, f))
    && (min === undefined || max === undefined || min <= max);
}

export function validAttributeFilters(category: PartCategory | undefined, input: unknown): input is AttributeFilters {
  if (!category || !input || typeof input !== 'object' || Array.isArray(input)) return false;
  const fields = hardwareFields(category);
  const entries = Object.entries(input);
  return entries.length > 0 && entries.length <= 64 &&
    entries.every(([key, value]) => Object.hasOwn(fields, key) && matchesShape(fields[key]!, value));
}

export function matchesAttributes(listing: Listing, query: PartQuery): boolean {
  const filters = query.attributeFilters;
  if (filters === undefined) return true;
  const specs = listing.specs;
  if (specs.kind !== 'part' || specs.category !== query.category || !validAttributeFilters(query.category, filters)) return false;
  for (const [path, requested] of Object.entries(filters)) {
    const evidence = listing.provenance?.[path];
    const value = evidence && evidence.source !== 'inferred' &&
      (query.specMode !== 'strict' || evidence.source === 'structured') &&
      !specs.attributeConflicts?.includes(path) ? specs.attributes?.[path] : undefined;
    if (requested === null) {
      if (value !== undefined) return false;
    } else if (typeof requested === 'object') {
      if (typeof value !== 'number' || !Number.isFinite(value) ||
        value < (requested.min ?? -Infinity) || value > (requested.max ?? Infinity)) return false;
    } else if (typeof requested === 'string') {
      if (typeof value !== 'string' || requested.trim().toLowerCase() !== value.trim().toLowerCase()) return false;
    } else if (value !== requested) return false;
  }
  return true;
}
