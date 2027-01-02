export const catalogCategories = ['ssd', 'hdd', 'ram', 'psu', 'gpu'] as const;
export interface CatalogItem {
  item: string; category: typeof catalogCategories[number]; brand: string; title: string;
  mpn: string; cents: number; specs: string[]; url: string;
  history: { date: string; cents: number }[];
}
export interface CatalogPage {
  sha256?: string; date: string; dates: string[]; total: number; observations: number;
  excluded: number; ignored: number; omitted: number; unavailable?: boolean; items: CatalogItem[];
}

export const catalogFilters = { q: '', category: '', date: '', max: '', order: 'price' };
export function catalogUrl(filters: typeof catalogFilters, offset: number) {
  const params = new URLSearchParams({ offset: String(offset), order: filters.order });
  for (const key of ['q', 'category', 'date'] as const) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  if (filters.max !== '') params.set('maxCents', String(Math.round(Number(filters.max) * 100)));
  return '/api/market/catalog?' + params;
}
