import type { LinkDecisions, LinkQuality } from '@pc-scout/core';

const vetoes = new Set(['invalid_gtin', 'mixed_offer', 'variant_conflict', 'conflicting_identifiers',
  'identity_changed', 'origin_evidence_changed']);

function empty(): LinkDecisions {
  return { listings: 0, linked: 0, automatic: 0, manual: 0, dismissed: 0, ambiguous: 0,
    vetoed: 0, unmatched: 0, unresolved: 0, fields: { low: 0, medium: 0, high: 0 } };
}

export function linkQuality(): LinkQuality {
  return { observed: empty(), versions: {} };
}

/** Only active product decisions count. An explicit dismissal has no link
 * and does not appear in the catalog's queue of outstanding decisions. */
export function observeDecision(report: LinkQuality, version: number, reason: string | null, linked: boolean) {
  const bucket = Number.isInteger(version) && version >= 1 && version <= 1024 ? String(version) : 'unknown';
  const group = report.versions[bucket] ??= empty();
  for (const out of [group, report.observed]) {
    out.listings++;
    if (linked) out.linked++;
    else if (reason && reason !== 'operator_removed') out.unresolved++;
    if (reason === 'operator_removed') out.dismissed++;
    else if (reason === 'operator_linked') out.manual++;
    else if (linked && (reason === 'checked_gtin' || reason === 'manufacturer_mpn')) out.automatic++;
    else if (reason && vetoes.has(reason)) out.vetoed++;
    else if (reason && reason !== 'insufficient_evidence') out.ambiguous++;
    else out.unmatched++;
  }
  return group;
}
