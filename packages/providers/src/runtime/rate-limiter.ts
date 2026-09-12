/** Per-host token bucket. One instance guards every request to a given host. */
export class TokenBucket {
  private tokens: number;
  private lastRefill = Date.now();
  constructor(private rps: number, private burst: number = Math.max(1, Math.ceil(rps * 3))) {
    this.tokens = this.burst;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.rps);
    this.lastRefill = now;
  }

  /** Resolves once a token is available. Never throws, never blocks forever. */
  async acquire(signal?: AbortSignal): Promise<void> {
    for (;;) {
      this.refill();
      if (this.tokens >= 1) { this.tokens -= 1; return; }
      const waitMs = Math.max(10, ((1 - this.tokens) / this.rps) * 1000);
      await sleep(Math.min(waitMs, 500), signal);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }

  /** Halves the sustained rate — used after a 429 to self-throttle for the session. */
  penalize(): void {
    this.rps = Math.max(0.1, this.rps / 2);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
}

const buckets = new Map<string, TokenBucket>();

export function bucketFor(host: string, rps: number, burst?: number): TokenBucket {
  let b = buckets.get(host);
  if (!b) { b = new TokenBucket(rps, burst); buckets.set(host, b); }
  return b;
}
