/** A profile is an allowlist for source identity and regional prices, never a grant. */
export interface RetailProfile {
  id: string;
  name: string;
  domain: string;
  region: string;
  currency: string;
  group: 'retailer' | 'boutique' | 'deals';
  routes: readonly RetailRoute[];
  marketplace?: boolean;
}

export type RetailRoute = 'merchant' | 'shopify' | 'woo' | 'sitemap' | 'api';
export interface RetailGrant {
  route: RetailRoute;
  host: string;
  until: number;
  path?: string;
  products?: string;
  children?: string;
}

function safePath(value: unknown): value is string {
  return typeof value === 'string' && /^\/[a-zA-Z0-9_-][a-zA-Z0-9_./-]{0,199}$/.test(value)
    && !value.includes('//') && !value.split('/').some(part => part === '.' || part === '..');
}

export function productHosts(profile: RetailProfile): string[] {
  const host = profile.domain;
  return host.startsWith('www.') ? [host, host.slice(4)] : [host];
}

/** Parse only operator configuration, never search input. No endpoint probing,
 * wildcard hosts, secret URLs, arbitrary regular expressions or fallback routes. */
export function retailAccess(profile: RetailProfile, config = process.env.PC_SCOUT_RETAIL_ROUTES, now = Date.now()):
    { state: 'unconfigured' | 'invalid' | 'expired' } | { state: 'approved'; grant: RetailGrant } {
  if (!config?.trim()) return { state: 'unconfigured' };
  let doc;
  try { doc = JSON.parse(config); } catch { return { state: 'invalid' }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { state: 'invalid' };
  if (!Object.hasOwn(doc, profile.id)) return { state: 'unconfigured' };
  const scope = doc[profile.id];
  if (!scope || scope.permission !== 'collection-comparison-and-history'
      || !profile.routes.includes(scope.route) || scope.region !== profile.region || scope.currency !== profile.currency
      || typeof scope.until !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(scope.until)) {
    return { state: 'invalid' };
  }
  const until = Date.parse(scope.until);
  if (!Number.isFinite(until) || new Date(until).toISOString() !== scope.until.replace(/(:\d\d)Z$/, '$1.000Z')) return { state: 'invalid' };
  if (until <= now) return { state: 'expired' };
  const { route, path, products, children } = scope;
  const host = scope.host ?? profile.domain;
  if (!productHosts(profile).includes(host) || (route === 'api' && scope.host !== undefined)) return { state: 'invalid' };
  const fields = ['permission', 'region', 'currency', 'until', 'route', 'host'];
  if (route === 'merchant' || route === 'sitemap') {
    if (!safePath(path) || path.endsWith('/')) return { state: 'invalid' };
    fields.push('path');
  }
  if (route === 'sitemap') {
    if (!safePath(products) || !products.endsWith('/') || (children !== undefined && !safePath(children))) {
      return { state: 'invalid' };
    }
    fields.push('products', 'children');
  }
  if (!Object.keys(scope).every(key => fields.includes(key))) return { state: 'invalid' };
  return { state: 'approved', grant: { route, host, until, path, products, children } };
}
