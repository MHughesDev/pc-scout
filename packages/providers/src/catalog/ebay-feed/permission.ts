// Independent of Browse, credentials, and the live provider registry.
// This is an operator assertion about an authorized private input, never a
// request to enable collection, distribution or an account.
export type FeedApproval = {
  product: 'buy-feed-v1'; marketplace: 'EBAY_US'; category: string;
  scope: 'private-comparison-and-history'; redistribution: 'none'; cost: 'free';
  from: string; until: string;
};

export function instant(v: string) {
  const t = Date.parse(v);
  if (!Number.isSafeInteger(t) || t < 0 || new Date(t).toISOString() !== v)
    throw new Error('Invalid UTC feed time');
  return t;
}

export function permission(grant: FeedApproval, now: number) {
  if (!Number.isSafeInteger(now) || grant?.product !== 'buy-feed-v1' || grant.marketplace !== 'EBAY_US' ||
      grant.scope !== 'private-comparison-and-history' || grant.redistribution !== 'none' || grant.cost !== 'free' ||
      typeof grant.category !== 'string' || !/^[1-9]\d{0,9}$/.test(grant.category) ||
      instant(grant.from) > now || instant(grant.until) <= now)
    throw new Error('Approved free US category Feed scope required');
}
