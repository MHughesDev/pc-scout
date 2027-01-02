import { prepareRetailImport } from '../retail-import.js';
import { regionalProfile } from './profiles.js';

export type Edition = { scope: Record<string, string>; rows: Array<{
  sku: string; mpn: string; title: string; link: string; price: string;
  tax: 'included' | 'excluded' | 'unknown'; basis: 'fixed-variant';
}> };

function safe(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 500 && value.trim() === value && value.length > 0 &&
    !/[\p{Cc}\p{Cf}]/u.test(value) && !value.startsWith('"');
}

export function regionalEdition({ scope, rows }: Edition, now = Date.now()) {
  const market = regionalProfile(scope.source!);
  if (market.domain !== scope.host || scope.kind !== 'part' || !Array.isArray(rows) ||
      !rows.length || rows.length > 5000) throw new Error('Invalid regional scope');
  const amounts = market.decimal === ',' ? /^(?:0|[1-9]\d{0,6}),\d{2}$/ : /^(?:0|[1-9]\d{0,6})\.\d{2}$/;
  const table = ['id\tsku\tmpn\ttitle\tlink\tprice'];
  const facts = rows.map(row => {
    const { sku, mpn, title, link, price, tax, basis } = row;
    if (Object.keys(row).length !== 7 || ![sku,mpn,title,link,price].every(safe) ||
        !/^[\w.-]{1,64}$/.test(sku) || !/^[\w.+/ -]{2,80}$/.test(mpn) ||
        !amounts.test(price) || basis !== 'fixed-variant' || !['included','excluded','unknown'].includes(tax))
      throw new Error('Invalid regional variant');
    const url = new URL(link);
    if (link !== 'https://' + market.domain + url.pathname || !market.product.test(url.pathname))
      throw new Error('Invalid regional product URL');
    const decimal = price.replace(',','.');
    table.push([sku, sku, mpn, title, link, decimal + ' ' + market.currency].join('\t'));
    return { sku, mpn, link, title, minor: Number(decimal.replace('.','')), tax };
  });
  // Use PC-24's permission, expiry, UTC capture, classification, duplicate
  // and currency checks on the same data before releasing any evidence.
  const checked = prepareRetailImport(scope, table.join('\n'), now);
  if (checked.rows.length !== facts.length) throw new Error('Incomplete regional snapshot');
  return { provider: checked.id, region: market.region, currency: market.currency, taxType: market.tax,
    observedAt: new Date(checked.run.startedMs).toISOString(), facts: facts.sort((a,b) => a.sku < b.sku ? -1 : 1) };
}
