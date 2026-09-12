/**
 * Canonical condition ladder.
 *
 * Every provider has its own vocabulary ("Seller refurbished", "Muy bueno",
 * "For parts or not working", numeric grades 1-5, Goodwill's "Untested"...).
 * They all get mapped onto this single ordered ladder so a user can say
 * "anything from refurb down to broken" once and have it mean the same thing
 * across 100+ sources.
 */
export const CONDITIONS = [
  'new',
  'new_other', // open box / new without retail packaging
  'refurb_manufacturer',
  'refurb_seller',
  'used_like_new',
  'used_good',
  'used_fair',
  'for_parts', // known faulty, untested, "as-is", broken
] as const;

export type Condition = (typeof CONDITIONS)[number];

export const CONDITION_LABELS: Record<Condition, string> = {
  new: 'New',
  new_other: 'Open box / New other',
  refurb_manufacturer: 'Refurbished (manufacturer)',
  refurb_seller: 'Refurbished (seller)',
  used_like_new: 'Used - like new',
  used_good: 'Used - good',
  used_fair: 'Used - fair',
  for_parts: 'For parts / not working',
};

/** 0 = mint, 7 = broken. Used for sorting and for "condition at least" filters. */
export const CONDITION_RANK: Record<Condition, number> = Object.fromEntries(
  CONDITIONS.map((c, i) => [c, i]),
) as Record<Condition, number>;

/** Groups the UI exposes as coarse toggles. */
export const CONDITION_GROUPS = {
  new: ['new', 'new_other'],
  refurbished: ['refurb_manufacturer', 'refurb_seller'],
  used: ['used_like_new', 'used_good', 'used_fair'],
  broken: ['for_parts'],
} as const satisfies Record<string, readonly Condition[]>;

export type ConditionGroup = keyof typeof CONDITION_GROUPS;

/**
 * Text patterns, most specific first. Order matters: "new" appears inside
 * "like new" and "new other", so the tighter patterns must win.
 */
const CONDITION_PATTERNS: Array<[RegExp, Condition]> = [
  [/\b(for\s*parts|not\s*working|spares?\s*(or|\/)\s*repair|as[-\s]?is|faulty|broken|doesn'?t\s*(power|boot|post)|no\s*(power|post|boot)|untested|parts\s*only|damaged|defective|dead)\b/i, 'for_parts'],
  [/\b(manufacturer\s*refurb|factory\s*refurb|certified\s*refurb|oem\s*refurb|renewed\s*premium|apple\s*certified)\b/i, 'refurb_manufacturer'],
  [/\b(seller\s*refurb|refurb(ished)?|renewed|recondition(ed)?|reacondicionado|remis\s*à\s*neuf|generalüberholt)\b/i, 'refurb_seller'],
  [/\b(open\s*box|openbox|new\s*other|new\s*\(other\)|new\s*-\s*open|nob|damaged\s*box|new\s*without\s*box)\b/i, 'new_other'],
  [/\b(like\s*new|mint|excellent|pristine|as\s*new|grade\s*a\+?|muy\s*bueno|sehr\s*gut|comme\s*neuf)\b/i, 'used_like_new'],
  [/\b(very\s*good|good\s*condition|grade\s*b|gently\s*used|lightly\s*used|bon\s*état|buen\s*estado)\b/i, 'used_good'],
  [/\b(acceptable|fair|grade\s*c|heavily\s*used|worn|scratch(es|ed)|cosmetic\s*(damage|wear))\b/i, 'used_fair'],
  [/\b(pre[-\s]?owned|second\s*hand|used|usado|gebraucht|occasion|usato)\b/i, 'used_good'],
  [/\b(brand\s*new|new\s*sealed|sealed|nib|bnib|nuevo|neu|neuf|nuovo|new)\b/i, 'new'],
];

/** Best-effort condition inference from arbitrary provider text. */
export function parseCondition(text: string | null | undefined): Condition | null {
  if (!text) return null;
  for (const [re, condition] of CONDITION_PATTERNS) {
    if (re.test(text)) return condition;
  }
  return null;
}

export function expandConditionGroups(groups: readonly ConditionGroup[]): Condition[] {
  const out = new Set<Condition>();
  for (const g of groups) for (const c of CONDITION_GROUPS[g]) out.add(c);
  return [...out];
}
