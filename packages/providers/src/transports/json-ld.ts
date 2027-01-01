import { createHash } from 'node:crypto';
import { canonicalGtin, knownCurrency, type RawListing, type RateLimitConfig } from '@pc-scout/core';
import { decimal, offerId, publicProductLink, retailInstant } from './offer-fields.js';
import { providerFetch } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';

type Node = Record<string, unknown>;
type Resolve = (value: unknown) => Node;
interface Market { currency?: string; region?: string; now?: number }

function fields(value: unknown): Node {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Node : {};
}

function values(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function schema(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/^https?:\/\/schema\.org\//i, '') : '';
}

function is(node: Node, type: string) {
  return values(node['@type']).some(t => schema(t) === type);
}

/** Only parse embedded JSON. Never dereference remote contexts, IDs or links. */
export function extractJsonLd(html: string): Node[] {
  const out: Node[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const [, attrs, body] of html.matchAll(re)) {
    if (!/\stype\s*=\s*["']application\/ld\+json(?:\s*;[^"']*)?["']/i.test(attrs!)) continue;
    try {
      for (const node of values(JSON.parse(body!)).map(fields)) {
        if (node['@graph']) out.push(...values(node['@graph']).map(fields).filter(n => Object.keys(n).length));
        else if (Object.keys(node).length) out.push(node);
      }
    } catch { /* One malformed script must not hide separate valid products. */ }
  }
  return out;
}

function productUrl(value: unknown, pageUrl: string, image = false): string | undefined {
  if (value != null && (typeof value !== 'string' || !value.trim())) return;
  try {
    const url = new URL(typeof value === 'string' ? value : pageUrl, pageUrl);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return;
    if (image || url.origin === new URL(pageUrl).origin) return publicProductLink(url);
  } catch { /* A malformed URL is not a listing. */ }
}

function currentOffer(value: Node, now: number) {
  for (const key of ['priceValidUntil', 'validThrough', 'validFrom']) {
    const raw = value[key];
    if (raw == null) continue;
    if (typeof raw !== 'string') return false;
    const start = key === 'validFrom';
    const at = retailInstant(raw, !start);
    if (!Number.isFinite(at) || (start ? now < at : now >= at)) return false;
  }
  return true;
}

function prices(offer: Node, market: Market, resolve: Resolve) {
  // Only a plain, unqualified unit price can substitute for Offer.price.
  const specs = values(offer.priceSpecification).map(resolve).filter(s =>
    is(s, 'UnitPriceSpecification') && currentOffer(s, market.now ?? Date.now()) && !s.validForMemberTier && !s.eligibleQuantity &&
    !s.eligibleTransactionVolume && !s.referenceQuantity && !s.billingDuration);
  const current = specs.filter(s => !s.priceType);
  const source = offer.price === undefined && current.length === 1 ? current[0]! : offer;
  const price = decimal(source.price);
  if (!price) return rejectRow('missing_price');
  const currency = offerId(source.priceCurrency ?? offer.priceCurrency)?.toUpperCase();
  if (!currency || !knownCurrency(currency) || (market.currency && currency !== market.currency)) {
    return rejectRow('invalid_currency');
  }
  const strike = specs.filter(s => schema(s.priceType) === 'StrikethroughPrice'
    && offerId(s.priceCurrency)?.toUpperCase() === currency);
  const before = strike.length === 1 ? decimal(strike[0]?.price) : undefined;
  return { price, currency, originalPrice: before && before > price ? before : undefined };
}

/** No destination-independent "cheapest" quote. Retain one exact, country-wide,
 * unconditional amount only when applicable rates agree in the offer currency. */
function shipping(offer: Node, currency: string, region: string | undefined, resolve: Resolve) {
  if (!region) return {};
  const quotes = new Set<number>();
  for (const rule of values(offer.shippingDetails).map(resolve)) {
    const destinations = values(rule.shippingDestination).map(resolve);
    if (!destinations.length) return {};
    for (const dest of destinations) {
      if (!dest.addressCountry) return {};
      if (dest.addressCountry !== region) continue;
      if (Object.keys(dest).some(k => !['@type', '@id', 'addressCountry'].includes(k))
        || rule.doesNotShip === true || rule.eligibleTransactionVolume || rule.eligibleQuantity ||
        rule.validForMemberTier || rule.shippingConditions || rule.freeShippingThreshold) return {};
      const rate = resolve(rule.shippingRate);
      const amount = decimal(rate.value);
      if (amount === undefined || rate.currency !== currency || rate.minValue != null || rate.maxValue != null) return {};
      quotes.add(amount);
    }
  }
  return quotes.size === 1 ? { shippingCost: [...quotes][0], shipsTo: [region] } : {};
}

function gtinOf(value: Node) {
  return offerId(value.gtin ?? value.gtin14 ?? value.gtin13 ?? value.gtin12 ?? value.gtin8);
}

function offerRow(node: Node, group: Node, offer: Node, pageUrl: string, market: Market, resolve: Resolve): RawListing | undefined {
  if (!currentOffer(offer, market.now ?? Date.now()) || (offer['@type'] && !is(offer, 'Offer')) || offer.validForMemberTier || offer.eligibleQuantity ||
      offer.eligibleTransactionVolume || offer.businessFunction && !/[/#]Sell$/.test(String(offer.businessFunction))) {
    return rejectRow('not_offer');
  }
  const name = offerId(node.name ?? group.name);
  if (!name) return rejectRow('parse_drift');
  const details = [offerId(node.size), offerId(node.color)].filter(v => v && !name.includes(v));
  const title = [name, ...details].join(' ');
  const url = productUrl(offer.url ?? node.url, pageUrl);
  if (!url) return rejectRow('invalid_link');
  const money = prices(offer, market, resolve);
  if (!money) return;
  const sku = offerId(offer.sku ?? node.sku);
  const mpn = offerId(offer.mpn ?? node.mpn);
  const barcode = gtinOf(offer) ?? gtinOf(node);
  const gtin = barcode && canonicalGtin(barcode) ? barcode : undefined;
  const brandNode = node.brand ?? group.brand;
  const brand = offerId(resolve(brandNode).name ?? brandNode);
  const seller = offerId(resolve(offer.seller).name ?? offer.seller);
  const variantId = sku ?? offerId(node.productID ?? node['@id']) ?? gtin ?? mpn;
  const id = offerId(offer['@id']) ?? variantId ?? pageUrl;
  const key = [id, seller ?? '', url, money.currency];
  if (variantId && variantId !== id) key.push(variantId);
  const availability = schema(offer.availability);
  const unavailable = /^(outofstock|soldout|discontinued)$/i.test(availability);
  const level = decimal(resolve(offer.inventoryLevel).value);
  const quantity = unavailable ? 0 : Number.isSafeInteger(level) ? level : undefined;
  const condition = schema(offer.itemCondition ?? node.itemCondition).replace(/Condition$/i, '');
  const images = values(node.image ?? group.image).map(v => offerId(resolve(v).url ?? v))
    .filter((v): v is string => !!v).map(v => productUrl(v, pageUrl, true));
  return {
    externalId: 'jsonld-' + createHash('sha256').update(JSON.stringify(key)).digest('hex'), url, title, ...money, ...shipping(offer, money.currency, market.region, resolve),
    condition: condition || undefined, images, quantity,
    description: typeof node.description === 'string' ? node.description : undefined,
    structured: { brand, sku, mpn, model: offerId(node.model), productGroupID: offerId(group.productGroupID) },
    identifiers: { sku, mpn, gtin },
    seller: { type: 'retailer', name: seller },
    availability: /^instock$/i.test(availability) && quantity !== 0 ? 'active' : undefined,
  };
}

function productRows(nodes: Node[], pageUrl: string, market: Market, fromPage: boolean): RawListing[] {
  const byId = new Map(nodes.filter(n => typeof n['@id'] === 'string').map(n => [n['@id'], n]));
  const resolve: Resolve = value => {
    const n = fields(value);
    return Object.keys(n).length === 1 && byId.has(n['@id']) ? byId.get(n['@id'])! : n;
  };
  const products = nodes.filter(n => is(n, 'Product') || is(n, 'ProductGroup') || !fromPage);
  const main = nodes.filter(n => is(n, 'WebPage') || is(n, 'ItemPage'))
    .flatMap(n => values(n.mainEntity).map(resolve)).filter(n => is(n, 'Product') || is(n, 'ProductGroup'));
  if (fromPage && !products.length && !main.length) invalidLayout('No structured product', 'parse_drift');
  const targets = main.length ? main : products;
  // Prefer a declared main entity or an exact page match over recommendation cards.
  const matchesPage = (node: Node) => !!node.url && productUrl(node.url, pageUrl) === pageUrl;
  const primary = targets.filter(n => matchesPage(n) || values(n.offers).map(resolve).some(matchesPage));
  const selected = !main.length && primary.length ? primary : targets;
  const variants = new Map<Node, Node>();
  for (const group of selected.filter(n => is(n, 'ProductGroup'))) {
    for (const variant of values(group.hasVariant).map(resolve)) variants.set(variant, group);
    for (const child of products) {
      if (child.isVariantOf && resolve(child.isVariantOf) === group) variants.set(child, group);
    }
  }
  for (const product of selected) {
    if (is(product, 'ProductGroup') || variants.has(product)) continue;
    const group = resolve(product.isVariantOf);
    if (!main.length && !primary.length && targets.length > 1 && !product.isVariantOf) continue;
    variants.set(product, group);
  }
  if (fromPage && !variants.size) invalidLayout('No unambiguous product or variants');
  const rows = new Map<string, RawListing>();
  for (const [node, group] of variants) {
    // A parent group's SKU, price or availability must never fill in a variant.
    for (const source of values(node.offers).map(resolve)) {
      const offers = is(source, 'AggregateOffer') ? values(source.offers).map(resolve) : [source];
      if (!offers.length) rejectRow('not_offer');
      for (const offer of offers) {
        const row = offerRow(node, group, offer, pageUrl, market, resolve);
        if (!row) continue;
        if (rows.has(row.externalId)) countQuality('duplicates');
        else rows.set(row.externalId, row);
      }
    }
  }
  return [...rows.values()];
}

export function jsonLdToListings(node: Node, pageUrl: string, market: Market = {}): RawListing[] {
  return productRows([node], pageUrl, market, false);
}

export function extractJsonLdListings(html: string, pageUrl: string, market: Market = {}): RawListing[] {
  return productRows(extractJsonLd(html), pageUrl, market, true);
}

export function jsonLdToListing(node: Node, pageUrl: string): RawListing | null {
  return jsonLdToListings(node, pageUrl)[0] ?? null;
}

interface ProductPage extends Market {
  url: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}

export async function fetchJsonLdListings(opts: ProductPage): Promise<RawListing[]> {
  const { text } = await providerFetch(opts.url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    checkRobots: true, strictOrigin: true, signal: opts.signal, retries: 0, cacheTtlMs: 60_000,
  });
  return extractJsonLdListings(text, opts.url, opts);
}

export async function fetchJsonLdListing(opts: ProductPage): Promise<RawListing | null> {
  return (await fetchJsonLdListings(opts))[0] ?? null;
}
