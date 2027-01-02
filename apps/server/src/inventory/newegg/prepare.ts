import { prepareRetailImport, RetailImportError } from '../retail-import.js';

const header = 'seller_id\tid\tsku\tmpn\ttitle\tlink\tprice\tshipping\tprice_basis\tminimum_order_quantity';
const publicId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const itemNumber = /^N82E\d{10,14}$/;
const unavailable = /^(?:unknown|anonymous|multiple|none|n_a|na|null|undefined|0+)$/i;

/** Stricter PC-24 exchange for selected, seller-scoped US parts.
 * A seller SKU is separate from the retailer's item number in the URL. */
export function prepareNewegg(scope: Record<string, string>, input: string, now = Date.now()) {
  if (scope.source !== 'newegg' || scope.region !== 'US' || scope.currency !== 'USD' ||
      scope.host !== 'www.newegg.com' || scope.kind !== 'part') throw new RetailImportError('scope');
  if (Buffer.byteLength(input) > 8 * 1024 * 1024) throw new RetailImportError('file_size');
  const lines = input.split(/\r?\n/, 5003);
  if (lines.at(-1) === '') lines.pop();
  if (lines.shift() !== header || !lines.length || lines.length > 5000) throw new RetailImportError('layout');
  const sellerItems = new Set<string>();
  for (const line of lines) {
    const fields = line.split('\t', 11);
    if (fields.length !== 10 || fields.some(f => !f || f !== f.trim() || /^"|[\p{Cc}\p{Cf}]/u.test(f)))
      throw new RetailImportError('layout');
    const [seller, item, sku, mpn, , link, price, shipping, basis, minimum] = fields as
      [string, string, string, string, string, string, string, string, string, string];
    if (![seller, sku].every(id => publicId.test(id) && !unavailable.test(id)) ||
        !/^[a-z0-9][a-z0-9_./+ -]{1,79}$/i.test(mpn) || unavailable.test(mpn) ||
        !itemNumber.test(item) || link !== 'https://www.newegg.com/p/' + item)
      throw new RetailImportError('identity');
    if (sellerItems.has(seller + ':' + item)) throw new RetailImportError('duplicate');
    sellerItems.add(seller + ':' + item);
    if (minimum !== '1' || basis !== 'whole_variant' || !/^\d{1,7}\.\d\d USD$/.test(price) ||
        !/^US:::\d{1,7}\.\d\d USD$/.test(shipping)) throw new RetailImportError('price_basis');
  }
  // Reuse the normal permission, time, kind, URL, price and seller checks.
  const prepared = prepareRetailImport(scope, input, now);
  if (prepared.rows.length !== lines.length || prepared.rows.some(r =>
    !sellerItems.has(r.externalId) || !r.identifiers?.sku || !r.identifiers.mpn ||
    (!r.shipping.free && !r.shipping.cost))) throw new RetailImportError('incomplete');
  return prepared;
}
