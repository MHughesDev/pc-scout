import type { RawListing, SearchContext } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { bestBuyPage } from '../runtime/request-guard.js';
import { collectPages } from '../runtime/pages.js';
import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, offerId, publicProductLink, retailInstant, stablePageKey } from './offer-fields.js';

interface Page {
  products: Array<Record<string, unknown>>;
  currentPage?: number;
  totalPages?: number;
}

function productUrl(value: unknown, sku?: string): string | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    if (!['www.bestbuy.com', 'bestbuy.com'].includes(url.hostname) || url.username || url.password
        || url.port || url.pathname === '/' || [...url.searchParams.keys()].some(k => /token|key|secret/i.test(k))) return;
    const pathSku = /\/(\d+)\.p\/?$/i.exec(url.pathname)?.[1];
    const selectors = [...url.searchParams].filter(([name]) => /^skuid$/i.test(name)).map(([, v]) => v);
    if ((!pathSku && !/^\/(?:site|product)\/[^/]+\/[A-Z0-9]+\/?$/i.test(url.pathname)) ||
        (pathSku && pathSku !== sku) || selectors.some(v => v !== sku)) return;
    url.protocol = 'https:';
    return publicProductLink(url);
  } catch { return; }
}

function cents(value: unknown) {
  const n = decimal(value);
  if (n !== undefined && Number(n.toFixed(2)) === n) return n;
}

function validUpdate(value: unknown, now: number) {
  if (value == null) return true;
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(value)) return false;
  // The Products API publishes a change instant, not a sale validity interval.
  const iso = value.replace(/\.\d{1,7}(?=Z|[+-])/, '');
  return Number.isFinite(retailInstant(iso)) && Date.parse(value) <= now;
}

export async function collectBestBuy(ctx: SearchContext): Promise<RawListing[]> {
  const key = process.env.BESTBUY_API_KEY?.trim();
  if (!key || !/^[!-~]{1,512}$/.test(key)) throw new Error('Invalid Best Buy key');
  const text = ctx.query.q?.trim() || (ctx.query.mode === 'part' && ctx.query.category?.replaceAll('_', ' ')) || 'computer';
  const words = text.match(/[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu);
  if (!words?.length || words.length > 24 || text.length > 240) return [];
  const filter = words.map(word => 'search=' + encodeURIComponent(word)).join('&');
  const checkpoint = bestBuyPage();
  let lastSku = 0;
  let lastEvidence: string | undefined;
  let pages: number | undefined;
  return collectPages(ctx, async (page, size) => {
    // A pass belongs to a single account. Never spend the previous key's
    // quota after withdrawal or combine pages from different credentials.
    if (process.env.BESTBUY_API_KEY?.trim() !== key) throw new Error('Best Buy key changed');
    const params = new URLSearchParams({
      apiKey: key, format: 'json', pageSize: String(size), page: String(page), sort: 'sku.asc',
      show: 'sku,upc,manufacturer,modelNumber,name,salePrice,regularPrice,priceRestriction,onSale,priceUpdateDate,image,url,condition,active,onlineAvailability,inStoreAvailability,freeShipping,shippingCost,homeDelivery',
    });
    const data = await providerFetchJson<Page>('https://api.bestbuy.com/v1/products(' + filter + '&active=true)?' + params, {
      providerId: 'bestbuy', rps: 2, burst: 2, signal: ctx.signal, strictOrigin: true,
    });
    if (!Array.isArray(data?.products) ||
        (data.currentPage !== undefined && data.currentPage !== page) ||
        (data.totalPages !== undefined && (!Number.isSafeInteger(data.totalPages) || data.totalPages < 0))) {
      invalidLayout('Invalid Best Buy page');
    }
    const confirmedPage = data.currentPage === page && data.totalPages !== undefined &&
      data.products.length <= size && (!data.products.length || page <= data.totalPages);
    if (data.products.length > size || (data.totalPages !== undefined && (
      (page > data.totalPages && !(page === 1 && !data.products.length && data.totalPages === 0))
      || (!data.products.length && (page > 1 || page < data.totalPages))
      || (pages !== undefined && pages !== data.totalPages)))) invalidLayout('Inconsistent Best Buy coverage');
    pages = data.totalPages;
    if (checkpoint && !confirmedPage) invalidLayout('Unconfirmed Best Buy page');
    if (!confirmedPage) ctx.progress?.({ phase: 'partial' });
    for (const p of data.products) {
      const sku = offerId(p?.sku);
      if (!sku || !/^[1-9]\d*$/.test(sku) || !Number.isSafeInteger(Number(sku))) continue;
      if (Number(sku) < lastSku) invalidLayout('Out of order Best Buy SKUs');
      const evidence = JSON.stringify([p.salePrice, p.priceRestriction, p.onlineAvailability, p.inStoreAvailability, p.active]);
      if (Number(sku) === lastSku && evidence !== lastEvidence) ctx.progress?.({ phase: 'partial' });
      lastSku = Number(sku);
      lastEvidence = evidence;
    }
    const items: RawListing[] = [];
    for (const p of data.products) {
      const sku = offerId(p?.sku);
      const price = cents(p?.salePrice);
      const url = productUrl(p?.url, sku);
      if (!sku || !/^[1-9]\d*$/.test(sku) || !Number.isSafeInteger(Number(sku))) { rejectRow('missing_id'); continue; }
      if (p.priceRestriction != null && p.priceRestriction !== '') { rejectRow('not_offer'); continue; }
      if (!validUpdate(p.priceUpdateDate, ctx.now())) { rejectRow('parse_drift'); continue; }
      if (!price) { rejectRow('missing_price'); continue; }
      if (!url) { rejectRow('invalid_link'); continue; }
      if (typeof p.name !== 'string' || !p.name.trim()) { rejectRow('parse_drift'); continue; }
      const brand = typeof p.manufacturer === 'string' ? p.manufacturer : undefined;
      const mpn = offerId(p.modelNumber);
      const upc = typeof p.upc === 'string' && /^\d{12}$/.test(p.upc) ? p.upc : undefined;
      const regular = cents(p.regularPrice);
      const offline = p.onlineAvailability === false;
      const pickup = offline && p.inStoreAvailability === true;
      const unavailable = p.active === false || (offline && p.inStoreAvailability === false);
      // A store hint is not an inventory count or a shipping quote to an address.
      const canShip = p.onlineAvailability === true && p.homeDelivery !== true && !unavailable && (!ctx.query.shipsTo || ctx.query.shipsTo === 'US');
      items.push({
        externalId: sku, url, title: p.name.trim(), currency: 'USD', price,
        images: typeof p.image === 'string' ? [p.image] : [],
        originalPrice: p.onSale !== false && regular && regular > price ? regular : undefined,
        condition: typeof p.condition === 'string' ? p.condition : undefined,
        identifiers: { sku, upc, mpn }, structured: { brand, mpn },
        freeShipping: canShip && p.freeShipping === true && p.shippingCost == null,
        shippingCost: canShip ? cents(p.shippingCost) : undefined,
        availability: !unavailable && p.onlineAvailability === true ? 'active' : undefined,
        quantity: unavailable ? 0 : undefined,
        localPickupOnly: pickup || undefined,
        seller: { name: 'Best Buy', type: 'retailer' },
      });
    }
    return {
      items, confirmedPage, totalPages: data.totalPages, hasMore: data.totalPages !== undefined ? page < data.totalPages : data.products.length === size,
      cursorKey: stablePageKey(data.products.map(p => p?.sku)),
    };
  }, checkpoint);
}
