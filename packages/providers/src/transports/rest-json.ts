import type { RateLimitConfig } from '@pc-scout/core';
import { providerFetch, providerFetchJson } from '../runtime/http.js';

/** Thin, typed wrapper for T1/T2/T3 JSON endpoints — the majority of providers. */
export async function getJson<T>(url: string, opts: {
  providerId: string; rateLimit: RateLimitConfig; headers?: Record<string, string>; signal?: AbortSignal; cacheTtlMs?: number;
}): Promise<T> {
  return providerFetchJson<T>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    headers: opts.headers, signal: opts.signal, cacheTtlMs: opts.cacheTtlMs,
  });
}

export async function postJson<T>(url: string, body: unknown, opts: {
  providerId: string; rateLimit: RateLimitConfig; headers?: Record<string, string>; signal?: AbortSignal;
}): Promise<T> {
  const { text } = await providerFetch(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...opts.headers }, signal: opts.signal,
  });
  return JSON.parse(text) as T;
}
