import type { SearchEvent } from '@pc-scout/core';

/** Holds recent events per search so a client that connects a beat late still gets the backlog. */
class SearchSession {
  events: SearchEvent[] = [];
  listeners = new Set<(e: SearchEvent) => void>();
  done = false;

  push(event: SearchEvent): void {
    this.events.push(event);
    if (event.type === 'search.completed' || event.type === 'search.error') this.done = true;
    for (const l of this.listeners) l(event);
  }
}

const sessions = new Map<string, SearchSession>();

export function createSession(id: string): SearchSession {
  const s = new SearchSession();
  sessions.set(id, s);
  // Sessions expire after 10 minutes so memory doesn't grow unbounded.
  setTimeout(() => sessions.delete(id), 10 * 60_000).unref();
  return s;
}

export function getSession(id: string): SearchSession | undefined {
  return sessions.get(id);
}
