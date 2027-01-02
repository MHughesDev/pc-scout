import type { DatabaseSync } from 'node:sqlite';
import type { FreshnessPolicy, MerchantDepthReport, MerchantSample } from '@pc-scout/core';
import { readEvidence, storedLifecycle } from './freshness.js';
import { conflicts, identityOf, type Identity, type Snapshot } from './identity.js';
import { deliveredCost, precision } from '../valuation/cost.js';

/** Only seller_scopes can establish the namespace. Never infer a merchant from
 * a URL or item title. Alias groups are private, caller-reviewed assertions. */
export type SellerReference = { provider: string; merchant: string | null };
export type SellerAliases = readonly (readonly SellerReference[])[];

function scope(provider: string, merchant: string | null) {
  return JSON.stringify([provider, merchant]);
}

export function resolveSellers(aliases: SellerAliases = []) {
  const identities = new Map<string, number>();
  for (const [index, group] of aliases.entries()) {
    if (group.length < 2) throw new Error('Incomplete seller alias group');
    for (const { provider, merchant } of group) {
      const key = scope(provider, merchant);
      if (!provider || merchant === '' || identities.has(key)) throw new Error('Invalid or overlapping seller aliases');
      identities.set(key, index);
    }
  }
  return (provider: string, marketplace: number | null, external: string) => {
    let merchant: string | null = null;
    if (marketplace === 1) {
      const encoded = /^([^:]+):[^:]+$/.exec(external)?.[1];
      if (!encoded) return null;
      try { merchant = decodeURIComponent(encoded); } catch { return null; }
      if (!merchant.trim()) return null;
    } else if (marketplace !== 0) return null;
    const key = scope(provider, merchant);
    // Mixed number/string keys cannot collide. Keep keys inside this module's
    // temporary sets and never put a resolver result into a public report.
    return { key: identities.get(key) ?? key, direct: marketplace === 0 };
  };
}

type Key = string | number;
interface Cohort {
  providers: Set<string>;
  sellers: Set<Key>;
  direct: Set<Key>;
  markets: Map<string, Set<Key>>;
  delivered: Map<string, Set<Key>>;
}

function distinct(scopes: Map<string, Set<Key>>, scope: string, key: Key) {
  const keys = scopes.get(scope) ?? new Set<Key>();
  keys.add(key);
  scopes.set(scope, keys);
  return keys.size;
}

/** One product at a time under the health transaction. Provider IDs and merchant
 * IDs stay private. Only distinct counts and bounded local product IDs escape. */
export function merchantDepth(db: DatabaseSync, policy: FreshnessPolicy, now: number,
  aliases: SellerAliases = []): MerchantDepthReport {
  const resolve = resolveSellers(aliases);
  const quotes = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='valuation_quotes_v1'").get()
    ? db.prepare(`SELECT destination, currency, charges FROM valuation_quotes_v1
        WHERE observation_id=? AND kind='ask' AND quantity=1`) : null;
  const report: MerchantDepthReport = {
    products: 0, priced: 0, unpriced: 0, competingProviders: 0, independentCompetition: 0,
    deliveredCompetition: quotes ? 0 : null, incompleteDelivery: quotes ? 0 : null,
    asks: 0, direct: 0, marketplace: 0, unknown: 0, withheld: 0,
    groups: { zero: { total: 0, examples: [] }, one: { total: 0, examples: [] }, multiple: { total: 0, examples: [] } },
  };
  const rows = db.prepare(`SELECT g.id AS product, CASE WHEN s.id IS NOT NULL THEN g.identity END AS identity, o.provider, o.external_id, o.last_ms,
      s.id, s.snapshot, m.marketplace, ${readEvidence}
    FROM products g
    LEFT JOIN product_decisions d ON d.product_id=g.id AND d.active=1
    LEFT JOIN offers o ON o.id=d.offer_id
    LEFT JOIN observations s ON s.id=o.latest AND s.format='fixed' AND s.amount>0
    LEFT JOIN seller_scopes m ON m.offer_id=o.id
    LEFT JOIN runs r ON r.id=s.run_id
    LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
    LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider
    ORDER BY g.id`);
  let sample: MerchantSample | undefined;
  let canonical: Identity | undefined;
  const cohorts = new Map<string, Cohort>();
  function finish() {
    if (!sample) return;
    report.products++;
    if (sample.asks) report.priced++;
    else report.unpriced++;
    if (sample.providers > 1) report.competingProviders++;
    if (sample.independent > 1) report.independentCompetition++;
    if (sample.delivered > 1 && report.deliveredCompetition !== null) report.deliveredCompetition++;
    const group = report.groups[sample.sellers === 0 ? 'zero' : sample.sellers === 1 ? 'one' : 'multiple'];
    group.total++;
    if (group.examples.length < 32) group.examples.push(sample);
  }
  for (const row of rows.iterate()) {
    const productId = Number(row.product);
    if (sample?.productId !== productId) {
      finish();
      cohorts.clear();
      canonical = undefined;
      sample = { productId, asks: 0, comparable: 0, unknown: 0, sellers: 0, providers: 0, independent: 0, delivered: 0 };
    }
    const provider = String(row.provider);
    if (!row.snapshot || provider.startsWith('import-')) continue;
    const item = JSON.parse(String(row.snapshot)) as Snapshot;
    if (item.isLot || item.lotSize || item.flags?.includes('bundle') || item.flags?.includes('lot') ||
        storedLifecycle(item, row, Number(row.last_ms), now, policy).state !== 'verified_active') continue;
    const seller = resolve(provider, row.marketplace == null ? null : Number(row.marketplace), String(row.external_id));
    sample.asks++;
    report.asks++;
    if (!seller) { report.unknown++; sample.unknown++; }
    else if (seller.direct) report.direct++;
    else report.marketplace++;
    canonical ??= JSON.parse(String(row.identity)) as Identity;
    const code = item.price.currency;
    // Never bridge a manual override, unknown condition or an unconfirmed kit.
    if (!item.condition || !/^[A-Z]{2}$/.test(item.region ?? '') || precision(code) === null ||
        !item.specs || !Array.isArray(item.flags) || conflicts(canonical, identityOf(item)) ||
        (item.category === 'memory' && !canonical.variant.modules)) {
      report.withheld++;
      continue;
    }
    sample.comparable++;
    const group = JSON.stringify([item.condition, item.region, code]);
    let cohort = cohorts.get(group);
    if (!cohort) {
      cohort = { providers: new Set(), sellers: new Set(), direct: new Set(), markets: new Map(), delivered: new Map() };
      cohorts.set(group, cohort);
    }
    cohort.providers.add(provider);
    sample.providers = Math.max(sample.providers, cohort.providers.size);
    if (seller) {
      cohort.sellers.add(seller.key);
      sample.sellers = Math.max(sample.sellers, cohort.sellers.size);
      // Cross-market merchant IDs may describe the same business. Only count
      // independently scoped direct stores or merchants within a single market.
      if (seller.direct) cohort.direct.add(seller.key);
      sample.independent = Math.max(sample.independent, seller.direct ? cohort.direct.size :
        distinct(cohort.markets, provider, seller.key));
    }
    let complete = false;
    if (quotes && item.shipping !== 'pickup') {
      for (const quote of quotes.iterate(row.id!)) {
        if (quote.currency !== code) continue;
        const destination = String(quote.destination);
        const costs = { ...JSON.parse(String(quote.charges)), destination, quantity: 1 };
        if (deliveredCost(item.price.amount, code, costs, code, now, null, 0).totalMinor === null) continue;
        complete = true;
        if (seller) sample.delivered = Math.max(sample.delivered, distinct(cohort.delivered, destination, seller.key));
      }
    }
    if (!complete && report.incompleteDelivery !== null) report.incompleteDelivery++;
  }
  finish();
  return report;
}
