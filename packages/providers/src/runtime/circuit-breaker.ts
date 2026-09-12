/** Opens after N consecutive failures for a provider; auto half-opens after cooldown. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  constructor(private threshold = 5, private cooldownMs = 60_000) {}

  isOpen(): boolean {
    if (this.failures < this.threshold) return false;
    if (Date.now() - this.openedAt > this.cooldownMs) { this.failures = Math.floor(this.threshold / 2); return false; }
    return true;
  }

  recordSuccess(): void { this.failures = 0; }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures === this.threshold) this.openedAt = Date.now();
  }
}

const breakers = new Map<string, CircuitBreaker>();

export function breakerFor(providerId: string): CircuitBreaker {
  let b = breakers.get(providerId);
  if (!b) { b = new CircuitBreaker(); breakers.set(providerId, b); }
  return b;
}
