// Native ESM so the standalone publication CLI uses the same rules as providers.
// RFC 9111 §5.1 includes Age: 0. An absent header does not establish
// an origin read either, so honor explicit intermediary hit signals too.
// Count a response once irrespective of the number of cache hops.
export function cachedResponse(headers) {
  return headers.has('age') ||
    /;\s*hit(?:=\?1)?\s*(?=[;,]|$)/i.test(headers.get('cache-status') ?? '') ||
    ['cf-cache-status', 'x-cache', 'x-cache-status', 'x-vercel-cache'].some(name =>
      /(?:^|[,\s_-])(?:hit|stale|updating|refreshhit|revalidated)(?=$|[,\s_-])/i.test(headers.get(name) ?? ''));
}

/** RFC 9110 Retry-After is either delay seconds or an HTTP date. */
export function retryAfterMs(value, now = Date.now()) {
  if (!value?.trim()) return undefined;
  const input = value.trim();
  if (/^\d+$/.test(input)) return Number(input) * 1000;
  const at = Date.parse(input);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}
