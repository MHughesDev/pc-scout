// Reject the whole row, including raw and auxiliary fields, before ordinary
// normalization or retention. Do not log the value or return a matched token.
const activation = /(?:^|[^a-z0-9])(?:[a-z0-9]{5}[-\s]){4}[a-z0-9]{5}(?![a-z0-9])|\b(?:product|licen[cs]e|activation|cd)[\s_-]*(?:key|code|number)\s*(?:[:=#-]|is\b)\s*[^\s,;]{5,}/i;
const credential = /^(?:product|licen[cs]e|activation|cd)[\s_.-]*(?:key|code)$/i;

function flagged(value: string) {
  if (activation.test(value)) return true;
  if (value.includes('%')) {
    try { return activation.test(decodeURIComponent(value)); } catch { /* inspect literal */ }
  }
  return false;
}

export function hasActivationMaterial(value: unknown): boolean {
  const seen = new Set<object>();
  let cells = 0;
  function visit(input: unknown, depth: number): boolean {
    if (++cells > 8192 || depth > 12) return true;
    if (typeof input === 'string') return flagged(input);
    if (!input || typeof input !== 'object' || seen.has(input)) return false;
    seen.add(input);
    for (const key of Object.keys(input)) {
      if (credential.test(key) || flagged(key) || visit(Reflect.get(input, key), depth + 1)) return true;
    }
    return false;
  }
  return visit(value, 0);
}

import { extractPartSpecs, type ExtractInput } from '../parse/specs.js';
import { reviewItem } from '../hardware/miscellaneous.js';

/** Review only. Release aggregate counts without values, titles or URLs. */
export function summarizeEntitlements(items: readonly ExtractInput[]) {
  if (items.length > 2000) throw new RangeError('Intake page too large');
  const result = { redacted: 0, entitlement: 0, complete: 0, accessory: 0, miscellaneous: 0,
    unclassified: 0, bundle: 0, hardware: 0 };
  for (const item of items) {
    if (hasActivationMaterial(item)) { result.redacted++; continue; }
    const review = reviewItem(extractPartSpecs(item).specs, item.title);
    result[review.kind]++;
    if (review.kind === 'entitlement' && !review.missing.length) result.complete++;
  }
  return result;
}
