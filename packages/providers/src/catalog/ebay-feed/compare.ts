import { instant } from './permission.js';
import type { stageFeed } from './stage.js';

type BrowseSample = {
  provider:'ebay-us'; rights:'private-feed-comparison'; until:string; checkedAt:string;
  ids:string[];
};

// Browse IDs already include a variation (0 for no selected variation).
// Never copy prices, infer a different variant, or change the check time.
export function browseOverlap(stage: ReturnType<typeof stageFeed>, sample?: BrowseSample, now = Date.now()) {
  if (sample === undefined) return null;
  if (!Number.isSafeInteger(now) || sample.provider !== 'ebay-us' || sample.rights !== 'private-feed-comparison' ||
      instant(sample.until) <= now || instant(sample.checkedAt) > now ||
      !Array.isArray(sample.ids) || sample.ids.length > 100_000)
    throw new Error('Ineligible Browse comparison');
  const matched = new Set<string>(), items = new Set<string>(), seen = new Set<string>();
  const feedItems = new Set([...stage.entries.values()].map(r => r.item));
  for (const id of sample.ids) {
    const item = typeof id === 'string' && /^v1\|([1-9]\d{0,19})\|(?:0|[1-9]\d{0,19})$/.exec(id)?.[1];
    if (!item) throw new Error('Invalid Browse item ID');
    seen.add(id);
    if (feedItems.has(item)) items.add(item);
    if (stage.entries.has(id)) matched.add(id);
  }
  return { checkedAt:sample.checkedAt, unique:seen.size, duplicates:sample.ids.length-seen.size,
    sharedItems:items.size, sharedVariants:matched.size, feedOnlyVariants:stage.entries.size-matched.size };
}
