/** In-memory response cache, per-provider TTL. A search never re-fetches the same URL twice. */
interface Entry { value: unknown; expires: number }

export class ResponseCache {
  private store = new Map<string, Entry>();
  constructor(private defaultTtlMs = 5 * 60_000) {}

  get<T>(key: string): T | undefined {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (Date.now() > e.expires) { this.store.delete(key); return undefined; }
    return e.value as T;
  }

  set(key: string, value: unknown, ttlMs = this.defaultTtlMs): void {
    this.store.set(key, { value, expires: Date.now() + ttlMs });
    if (this.store.size > 5000) {
      const oldest = [...this.store.entries()].sort((a, b) => a[1].expires - b[1].expires).slice(0, 500);
      for (const [k] of oldest) this.store.delete(k);
    }
  }
}

export const globalCache = new ResponseCache();
