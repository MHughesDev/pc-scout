import type { SearchEvent, SearchQuery } from '@pc-scout/core';

const BASE = '/api';

export async function startSearch(query: Partial<SearchQuery>): Promise<string> {
  const res = await fetch(`${BASE}/search`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
  });
  const data = await res.json();
  return data.searchId as string;
}

export function streamSearch(searchId: string, onEvent: (e: SearchEvent) => void, onDone: () => void): () => void {
  const source = new EventSource(`${BASE}/search/${searchId}/stream`);
  source.onmessage = (msg) => {
    try {
      const event = JSON.parse(msg.data) as SearchEvent;
      onEvent(event);
      if (event.type === 'search.completed' || event.type === 'search.error') { onDone(); source.close(); }
    } catch {
      // ignore malformed frame
    }
  };
  source.onerror = () => { onDone(); source.close(); };
  return () => source.close();
}

export async function fetchFacets(mode: 'pc' | 'part', category?: string) {
  const params = new URLSearchParams({ mode });
  if (category) params.set('category', category);
  const res = await fetch(`${BASE}/facets?${params}`);
  return res.json();
}

export async function fetchProviders() {
  const res = await fetch(`${BASE}/providers`);
  return res.json();
}
