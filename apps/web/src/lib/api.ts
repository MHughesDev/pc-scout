import type { SearchEvent, SearchQuery } from '@pc-scout/core';

const BASE = '/api';

export async function startSearch(query: Partial<SearchQuery>, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${BASE}/search`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query), signal,
  });
  if (!res.ok) throw new Error(`Search request failed (HTTP ${res.status}).`);
  const data = await res.json();
  if (typeof data?.searchId !== 'string' || !data.searchId) throw new Error('Missing search ID.');
  return data.searchId;
}

/** A broken stream must never turn a preview into a completed search. */
export function streamSearch(searchId: string, onEvent: (event: SearchEvent) => void): () => void {
  const source = new EventSource(`${BASE}/search/${encodeURIComponent(searchId)}/stream`);
  let closed = false;
  const stop = () => { if (!closed) { closed = true; source.close(); } };
  const fail = (message: string) => {
    if (closed) return;
    stop();
    onEvent({ type: 'search.error', message, fatal: true });
  };

  source.onmessage = (msg) => {
    if (closed) return;
    let event: SearchEvent;
    try {
      event = JSON.parse(msg.data);
      if (!event || typeof event.type !== 'string') throw new Error();
    } catch {
      fail('The result stream was unreadable. Please retry.');
      return;
    }
    if (event.type === 'search.started' && event.searchId !== searchId) {
      fail('The result stream belongs to another search.');
      return;
    }
    onEvent(event);
    if (event.type === 'search.completed' || event.type === 'search.error') stop();
  };
  source.onerror = () => fail('The connection closed before results were complete. Please retry.');
  return stop;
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
