interface Entry { value: unknown; expires: number; bytes: number }

// Charge two bytes per code unit for stored keys and payloads. Keep the
// separate entry cap for metadata. This is a budget, not a JS heap reading.
function weight(key: string, value: unknown) {
  let units = key.length;
  try {
    if (value && typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
      // Never copy a potentially multi-megabyte HTTP body just to measure it.
      const { text, ...metadata } = value;
      units += text.length + JSON.stringify(metadata).length;
    } else {
      units += JSON.stringify(value).length;
    }
  } catch {
    // Non-serializable values cannot be accounted for. Serve without caching.
    return Infinity;
  }
  return 2 * units;
}

/** Bounded in-process response cache. Evict oldest insertions without sorting the entire map. */
export class ResponseCache {
  private readonly store = new Map<string, Entry>();
  private bytes = 0;

  constructor(
    private readonly defaultTtlMs = 5 * 60_000,
    private readonly maxBytes = 32 * 1024 * 1024,
    private readonly maxEntries = 5000,
  ) {
    if (!Number.isSafeInteger(maxBytes) || !Number.isSafeInteger(maxEntries) || maxBytes < 0 || maxEntries < 0) {
      throw new RangeError('Invalid cache capacity');
    }
  }

  private remove(key: string) {
    const entry = this.store.get(key);
    if (entry) {
      this.bytes -= entry.bytes;
      this.store.delete(key);
    }
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return;
    if (Date.now() >= entry.expires) { this.remove(key); return; }
    return entry.value as T;
  }

  set(key: string, value: unknown, ttlMs = this.defaultTtlMs): void {
    this.remove(key);
    if (!this.maxEntries || !Number.isFinite(ttlMs) || ttlMs <= 0) return;
    const bytes = weight(key, value);
    if (bytes > this.maxBytes) return;
    while (this.store.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      const oldest = this.store.keys().next();
      if (oldest.done) return;
      this.remove(oldest.value);
    }
    this.store.set(key, { value, expires: Date.now() + ttlMs, bytes });
    this.bytes += bytes;
  }
}

export const globalCache = new ResponseCache();
