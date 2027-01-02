import { retailProfile } from '@pc-scout/providers';
import { loadStorage } from '../../market/storage/store.js';
import { identifiers } from '../../market/storage/identifiers.js';

const profiles = new Map([
  ['amazon-us', { seller: 'Amazon', path: /^\/dp\/([A-Z0-9]{10})$/ }],
  ['walmart', { seller: 'Walmart', path: /^\/ip\/(\d{5,16})$/ }],
  ['aliexpress-us', { seller: 'AliExpress', path: /^\/item\/(\d{5,20})\.html$/ }],
  ['alibaba-us', { seller: 'Alibaba', path: /^\/product-detail\/[\w-]+_(\d{5,20})\.html$/ }],
  ['temu-us', { seller: 'Temu', path: /^\/goods\.html\?goods_id=(\d{5,20})$/ }],
]);

export function marketplaceSite(source: string) {
  const p = profiles.get(source);
  const profile = retailProfile(source);
  if (!p || !profile.marketplace || !profile.routes.includes('merchant') ||
      profile.region !== 'US' || profile.currency !== 'USD') throw new Error('Unsupported marketplace');
  return { ...p, host: profile.domain };
}

// An independently published item ID cannot establish a seller or child.
export function publishedItems() {
  const book = loadStorage(null);
  const day = book.meta.through;
  const rows = book.rows.filter(r => r.date === day);
  const ids = identifiers(null, day, rows);
  if (!ids) throw new Error('Missing seller IDs');
  return [...profiles].map(([source, { seller }]) => {
    const matching = rows.filter(r => r.seller === seller);
    const assigned = matching.flatMap(r => ids.byRow.get(r)?.token ?? []);
    return { source, day, rows: matching.length, assigned: assigned.length,
      withheld: matching.length - assigned.length, distinct: new Set(assigned).size };
  });
}
