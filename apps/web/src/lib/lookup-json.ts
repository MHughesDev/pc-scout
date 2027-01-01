/** Browser-only price lookups. Bound the decoded body, even when Content-Length is missing. */
export async function lookupJson(response: Response, maxBytes: number, error: () => Error): Promise<unknown> {
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    await response.body?.cancel();
    throw error();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      if ((bytes += value.byteLength) > maxBytes) throw error();
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    throw error();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function liveLookupOptions(signal: AbortSignal) {
  return {
    method: 'GET', signal, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
  } satisfies RequestInit;
}
