import type { LinkDecisions, LinkQuality, LabeledLinks, LinkTrial } from '@pc-scout/core';
import control from './link-control.json' with { type: 'json' };

const vetoes = new Set(['invalid_gtin', 'mixed_offer', 'variant_conflict', 'conflicting_identifiers',
  'identity_changed', 'origin_evidence_changed']);

function empty(): LinkDecisions {
  return { listings: 0, linked: 0, automatic: 0, manual: 0, dismissed: 0, ambiguous: 0,
    vetoed: 0, unmatched: 0, unresolved: 0, fields: { low: 0, medium: 0, high: 0 } };
}

export function linkQuality(): LinkQuality {
  return { observed: empty(), versions: {}, synthetic: syntheticTrial(), field: null };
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

type Results = { linked: number; separate: number; review: number };
const support = (row: Results) => row.linked + row.separate + row.review;

/** Review is an abstention, not a false split. Recall does include positive
 * examples sent to review. Unknown ground truth never supplies a negative. */
export function labeledLinks({ same, incompatible, insufficient }:
  Record<'same' | 'incompatible' | 'insufficient', Results>): LabeledLinks {
  const positives = support(same), negatives = support(incompatible), withheld = support(insufficient);
  const predicted = same.linked + incompatible.linked;
  return {
    support: positives + negatives + withheld, positives, negatives, withheld,
    falseJoins: incompatible.linked, falseSplits: same.separate, missed: same.separate + same.review,
    unsupportedJoins: insufficient.linked, abstentions: same.review + incompatible.review + insufficient.review,
    precision: positives && negatives && predicted ? same.linked / predicted : null,
    recall: positives && negatives ? same.linked / positives : null,
  };
}

function syntheticTrial(): LinkTrial {
  return {
    revision: control.revision, parser: control.parser, suite: control.suite,
    groups: control.groups.map(g => ({ label: g.label, disagreements: g.disagreements,
      forward: labeledLinks(g.forward), reversed: labeledLinks(g.reversed) })),
  };
}
