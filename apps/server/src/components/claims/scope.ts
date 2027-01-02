import { PART_CATEGORIES, hardwareFields, type PartCategory } from '@pc-scout/core';

export interface Part {
  mpn: string;
  revision: string;
  section: string;
}
export interface Scope {
  source: string;
  edition: string;
  attribution: string;
  license: string;
  maker: string;
  category: PartCategory;
  approvedMs: number;
  expiresMs: number;
  observedMs: number;
  verifiedMs?: number;
  uses: ('local-review' | 'compatibility')[];
  fields: string[];
  parts: Part[];
}

export function literal(value: unknown, max = 96): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max &&
    !/[\p{Cc}\p{Cf}<>]/u.test(value) &&
    !/^(?:unknown|not specified|varies|n\/?a|all|none|any|unspecified|tbd|[-?]+)$/i.test(value);
}
export function exact(value: unknown): value is string {
  return literal(value) && /^[\p{L}\p{N}][\p{L}\p{N}_.+/#-]*$/u.test(value) &&
    !/(?:^|[._-])x+$|^(?:family|series|generic)$/i.test(value);
}

export function assertScope(scope: Scope, now: number) {
  const clock = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= now;
  if (!scope || !Number.isSafeInteger(now) || !literal(scope.source, 1024) || !URL.canParse(scope.source) ||
    !literal(scope.edition) || !literal(scope.attribution, 256) || !literal(scope.maker) || !literal(scope.license, 128) ||
    !PART_CATEGORIES.includes(scope.category) || !clock(scope.approvedMs) || !clock(scope.observedMs) ||
    (scope.verifiedMs !== undefined && (!clock(scope.verifiedMs) || scope.verifiedMs < scope.observedMs)) ||
    !Number.isSafeInteger(scope.expiresMs) || scope.expiresMs <= now) throw Error('invalid-or-expired-scope');
  const u = new URL(scope.source);
  if (u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password || u.search || u.hash ||
    /[?#\\\s]/.test(scope.source)) throw Error('invalid-source');
  if (!Array.isArray(scope.uses) || !scope.uses.includes('local-review') ||
    scope.uses.some(u => !['compatibility','local-review'].includes(u)) ||
    !Array.isArray(scope.fields) || !scope.fields.length || scope.fields.length > 64 ||
    scope.fields.some(f => !literal(f) || f.startsWith('product.') || !Object.hasOwn(hardwareFields(scope.category), f)) ||
    new Set(scope.fields).size !== scope.fields.length) throw Error('unapproved-fields');
  if (!Array.isArray(scope.parts) || !scope.parts.length || scope.parts.length > 5000 ||
    scope.parts.some(p => !p || !exact(p.mpn) || !/\d/.test(p.mpn) || !exact(p.revision) || !literal(p.section)) ||
    new Set(scope.parts.map(partKey)).size !== scope.parts.length) throw Error('exact-parts-required');
}
export const partKey = (p: Part) => JSON.stringify([p.mpn, p.revision, p.section]);
