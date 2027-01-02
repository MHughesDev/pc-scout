import { marketplaceSite } from './profiles.js';

export type MarketplaceRow = {
  seller: string; offer: string; parent: string; child: string; selected: string; link: string;
  currency: 'USD'; minimum: number; basis: 'fixed' | 'welcome' | 'negotiated' | 'range' | 'membership';
  price: string;
};
export type MarketplaceFile = {
  source: string; supplier: string; region: 'US'; observedAt: string; until: string;
  rights: 'collection-comparison-and-history'; rows: MarketplaceRow[];
};

function instant(value: string) {
  const time = Date.parse(value);
  if (!Number.isSafeInteger(time) || time < 0 || new Date(time).toISOString() !== value)
    throw new Error('Expected a UTC instant with milliseconds');
  return time;
}

function id(value: string) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value) &&
    !/^(?:unknown|null|none|undefined|anonymous|0+)$/i.test(value);
}

/** One complete normalized supplier export. Only unconditional prices survive. */
export function marketplaceEdition(file: MarketplaceFile, now = Date.now()) {
  const site = marketplaceSite(file.source);
  if (!Number.isSafeInteger(now) || file.region !== 'US' || file.rights !== 'collection-comparison-and-history' ||
      instant(file.observedAt) > now || instant(file.until) <= now || !id(file.supplier) ||
      !Array.isArray(file.rows) || !file.rows.length || file.rows.length > 5000) throw new Error('File scope');
  const offers = new Set<string>(), pairs = new Set<string>();
  const reasons = { minimum:0, welcome:0, negotiated:0, range:0, membership:0 };
  const facts = file.rows.map(r => {
    const prefix = 'https://' + site.host;
    if (![r.seller,r.offer,r.parent,r.child,r.selected].every(id) || r.parent === r.child ||
        Object.keys(r).length !== 10 || r.currency !== 'USD' || !Number.isSafeInteger(r.minimum) || r.minimum < 1 ||
        typeof r.link !== 'string' || r.link.length > 512 || !r.link.startsWith(prefix) ||
        site.path.exec(r.link.slice(prefix.length))?.[1] !== r.selected ||
        (['amazon-us','walmart'].includes(file.source) ? r.child !== r.selected : r.parent !== r.selected))
      throw new Error('Invalid marketplace variant');
    const key = r.seller + ':' + r.offer, pair = r.seller + ':' + r.child;
    if (offers.has(key) || pairs.has(pair)) throw new Error('Duplicate seller ID binding');
    offers.add(key);
    pairs.add(pair);
    if (typeof r.price !== 'string' || typeof r.basis !== 'string' ||
        !(r.basis === 'fixed' || Object.hasOwn(reasons,r.basis) && String(r.basis) !== 'minimum'))
      throw new Error('Invalid quote');
    const reason = r.minimum !== 1 ? 'minimum' : r.basis !== 'fixed' ? r.basis : null;
    if (reason) reasons[reason]++;
    else if (!/^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(r.price) || r.price === '0.00') throw new Error('Invalid USD price');
    return { key, pair, parent:r.parent, selected:r.selected, reason,
      cents:reason ? null : Number(r.price.replace('.','')) };
  });
  return { source:file.source, supplier:file.supplier, observedAt:file.observedAt, reasons,
    facts:facts.sort((a,b) => a.key < b.key ? -1 : 1), accepted:facts.filter(r => r.cents !== null).length };
}
