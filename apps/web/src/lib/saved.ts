import { supportsListingFilters, type ProviderDefinition, type SearchQuery } from '@pc-scout/core';
import { DEFAULT_DRAFT, toSearchQuery, type DraftQuery } from './query.js';

export interface Schedule {
  name: string;
  query: SearchQuery;
  intervalMinutes: number;
  enabled: boolean;
}

export interface SavedSearch extends Schedule {
  id: string;
  revision: number;
  nextRunMs: number | null;
  lastRunMs: number | null;
  status: string;
}

export interface SavedPage {
  items: SavedSearch[];
  total: number;
  workerEnabled: boolean;
  schedules?: {
    due: number; leased: number; waiting: number; delayed: number;
    invalid: number; partial: number; failed: number; pageCheckpoints: number;
  };
}

export type Source = Pick<ProviderDefinition, 'id' | 'name' | 'cost' | 'enabled' | 'hasLiveFetch' | 'kinds' | 'categories' | 'listingTypes' | 'unsupportedFilters' | 'requiresKeyword'>
  & { readiness: string; regions?: string[]; freeCredentials?: boolean };

export function availableSources(sources: Source[], draft: DraftQuery): Source[] {
  const query = toSearchQuery(draft);
  const { regions } = query;
  return sources.filter(s => s.enabled && s.hasLiveFetch && ['free_open', 'free_key', 'free_quota'].includes(s.cost)
    && s.freeCredentials !== false && s.kinds.includes(draft.mode)
    && (!regions?.length || !s.regions || s.regions.includes('*') || s.regions.some(region => regions.includes(region)))
    && supportsListingFilters(s, query)
    && (draft.mode !== 'part' || !draft.category || !s.categories?.length || s.categories.includes(draft.category)));
}

/** Do not silently drop API-only constraints when copying a search into the form. */
export function copyFilters(query: SearchQuery): DraftQuery | undefined {
  const { includeProviders, ...fields } = query;
  const pickupCountry = query.regions?.length === 1 && query.countries?.length === 1 &&
    query.regions[0] === query.countries[0] ? query.regions[0] : undefined;
  const defined = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  const draft = { ...DEFAULT_DRAFT, ...defined, pickupCountry };
  const form = toSearchQuery(draft);
  for (const [key, value] of Object.entries(fields)) {
    if (JSON.stringify(Reflect.get(form, key)) !== JSON.stringify(value)) return undefined;
  }
  return draft;
}

const base = '/api/saved-searches';
export const pageSize = 20;
const local = { 'x-pc-scout': 'local' };

async function request(url: string, options: RequestInit) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (response.status === 409 || response.status === 404) {
    throw new Error('This search changed. Refresh the list before trying again.');
  }
  if (response.status === 400) throw new Error('Check the name, filters, schedule and selected sources.');
  if (!response.ok) throw new Error(`Could not access saved searches (HTTP ${response.status}).`);
  return response;
}

export async function readPage(offset: number, signal: AbortSignal): Promise<SavedPage> {
  const res = await request(`${base}?limit=${pageSize}&offset=${offset}`, { headers: local, signal });
  return res.json();
}

export async function writeSchedule(data: Schedule, previous?: SavedSearch) {
  const { name, query, enabled, intervalMinutes } = data;
  const url = previous ? `${base}/${encodeURIComponent(previous.id)}` : base;
  await request(url, {
    method: previous ? 'PUT' : 'POST',
    headers: { ...local, 'content-type': 'application/json' },
    body: JSON.stringify({ name, query, enabled, intervalMinutes, revision: previous?.revision }),
  });
}

export async function pauseSchedule(previous: SavedSearch) {
  await request(`${base}/${encodeURIComponent(previous.id)}/pause?revision=${previous.revision}`, {
    method: 'POST', headers: local,
  });
}

export async function removeSchedule(previous: SavedSearch) {
  await request(`${base}/${encodeURIComponent(previous.id)}?revision=${previous.revision}`, {
    method: 'DELETE', headers: local,
  });
}
