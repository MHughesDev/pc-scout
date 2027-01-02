import type { PartSpecs } from '../types/listing.js';

const parentAccessory = /\b(?:gpu (?:support )?bracket|(?:support )?bracket|stand|cover|backplate|replacement fans?|fan shroud|holder|heatsink)\s+(?:for|compatible with)\s+(.{1,80}?)(?:[,;|]|$)/i;
export function accessoryParent(title: string) {
  return title.slice(0, 500).match(parentAccessory)?.[1]?.trim();
}

export function reviewItem(spec: PartSpecs, title: string) {
  const a = spec.attributes ?? {};
  if (spec.category === 'os_software') {
    const missing = ['edition','platform','termMonths','seats','medium'].filter(k => a['os_software.' + k] === undefined);
    return { kind: 'entitlement' as const, missing, reason: 'unverified_entitlement' };
  }
  if (!spec.category) return { kind: 'unclassified' as const, reason: 'unknown_category' };
  if (spec.category === 'other') {
    const parent = a['other.parentModel'] ?? accessoryParent(title);
    const included = a['other.includedCount'];
    return { kind: parent ? 'accessory' as const : 'miscellaneous' as const, parent, included,
      reason: parent ? 'accessory_parent' : 'miscellaneous_review' };
  }
  if (/\b(?:with|includes?|bundled with)\s+(?:a\s+)?(?:windows|office|software)\b[^,;]{0,50}\b(?:licen[cs]e|key)\b/i.test(title)) {
    return { kind: 'bundle' as const, reason: 'bundled_entitlement' };
  }
  return { kind: 'hardware' as const, reason: undefined };
}
