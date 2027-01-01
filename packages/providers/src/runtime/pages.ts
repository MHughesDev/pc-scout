import { countQuality, invalidLayout } from './quality.js';
import type { RawListing, SearchContext } from '@pc-scout/core';

export interface NumberedPage {
  items: RawListing[];
  hasMore: boolean;
  /** Optional pre-filter identity signature, useful for empty matched pages. */
  cursorKey?: string;
}

/** Numbered public listings only. The adapter controls the endpoint.
 * Never fetch arbitrary URLs from page links returned by a provider. */
export async function collectPages(
  ctx: SearchContext,
  read: (page: number, size: number) => Promise<NumberedPage>,
): Promise<RawListing[]> {
  const deadline = ctx.now() + ctx.budgetMs;
  const limit = Math.min(500, Math.max(0, Math.floor(ctx.limit)));
  const pageSize = Math.min(100, limit);
  const seen = new Set<string>();
  const rows = new Map<string, RawListing>();
  const partial = (pages: number) => ctx.progress?.({ phase: 'partial', pages, fetched: rows.size });
  for (let page = 1; page <= 5 && rows.size < limit; page++) {
    let result: NumberedPage;
    try {
      ctx.signal.throwIfAborted();
      if (ctx.now() >= deadline) throw new DOMException('Deadline', 'AbortError');
      result = await read(page, pageSize);
      if (!Array.isArray(result?.items)) invalidLayout('Invalid page');
    } catch (error) {
      if (!rows.size) throw error;
      partial(page - 1);
      break;
    }

    const ids = result.items.map((item) => item.externalId);
    const signature = result.cursorKey || (ids.length ? JSON.stringify(ids.slice().sort()) : undefined);
    if (signature && seen.has(signature)) {
      countQuality('duplicates', result.items.length);
      partial(page);
      break;
    }
    if (signature) seen.add(signature);
    for (const [index, item] of result.items.entries()) {
      if (rows.size === limit) {
        countQuality('capped', result.items.length - index);
        partial(page);
        break;
      }
      if (rows.has(item.externalId)) countQuality('duplicates');
      else rows.set(item.externalId, item);
    }
    ctx.progress?.({ phase: 'fetching', fetched: rows.size, pages: page });
    if (!result.hasMore) break;
    if (page === 5 || rows.size >= limit) { partial(page); break; }
  }
  return [...rows.values()];
}
