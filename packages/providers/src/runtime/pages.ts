import { countQuality, invalidLayout } from './quality.js';
import type { RawListing, SearchContext } from '@pc-scout/core';
import type { ScheduledPage } from './request-guard.js';

export interface NumberedPage {
  confirmedPage?: boolean;
  totalPages?: number;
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
  checkpoint?: ScheduledPage & {
    stable?: { after: number; total?: number; confirmed: number; withheld: number; repeated: number; ids: number[] };
  },
): Promise<RawListing[]> {
  const deadline = ctx.now() + ctx.budgetMs;
  const limit = Math.min(500, Math.max(0, Math.floor(ctx.limit)));
  const pageSize = Math.min(100, limit);
  const seen = new Set<string>();
  const rows = new Map<string, RawListing>();
  const partial = (pages: number) => ctx.progress?.({ phase: 'partial', pages, fetched: rows.size });
  const first = checkpoint?.first ?? 1;
  if (!Number.isSafeInteger(first) || first < 1 || first > 5) throw new RangeError('Invalid page checkpoint');
  let pages = 0;
  for (let page = first; page <= 5 && rows.size < limit; page++) {
    let result: NumberedPage;
    try {
      ctx.signal.throwIfAborted();
      if (ctx.now() >= deadline) throw new DOMException('Deadline', 'AbortError');
      result = await read(page, pageSize);
      ctx.signal.throwIfAborted();
      if (!Array.isArray(result?.items)) invalidLayout('Invalid page');
    } catch (error) {
      if (!rows.size) throw error;
      partial(pages);
      break;
    }

    pages++;
    const ids = result.items.map((item) => item.externalId);
    const stable = checkpoint?.stable;
    if (stable && checkpoint) {
      // Numbered offsets are safe only with an adapter-confirmed page and a
      // strictly increasing, public numeric identity across page boundaries.
      let last = stable.after;
      let order = true;
      for (const id of ids) {
        const value = Number(id);
        if (!Number.isSafeInteger(value) || String(value) !== id || value <= last) {
          if (value === last || value === stable.after) stable.repeated++;
          order = false;
          break;
        }
        last = value;
      }
      const total = result.totalPages;
      if (!result.confirmedPage || !order || !ids.length || ids.length > pageSize ||
          total === undefined || !Number.isSafeInteger(total) || total < page ||
          (stable.total !== undefined && stable.total !== total) || result.hasMore !== (page < total)) {
        stable.withheld++;
        checkpoint.next = 1;
        partial(pages);
        break;
      }
      stable.total = total;
    }
    const signature = result.cursorKey || (ids.length ? JSON.stringify(ids.slice().sort()) : undefined);
    if (signature && seen.has(signature)) {
      countQuality('duplicates', result.items.length);
      partial(pages);
      break;
    }
    if (signature) seen.add(signature);
    let complete = true;
    for (const [index, item] of result.items.entries()) {
      if (rows.size === limit) {
        complete = false;
        countQuality('capped', result.items.length - index);
        partial(pages);
        break;
      }
      if (rows.has(item.externalId)) countQuality('duplicates');
      else rows.set(item.externalId, item);
    }
    if (checkpoint && complete && result.confirmedPage) {
      if (stable) {
        stable.confirmed++;
        stable.after = Number(ids.at(-1));
        stable.ids.push(ids.length);
      }
      checkpoint.next = result.hasMore && page < 5 ? page + 1 : 1;
    }
    ctx.progress?.({ phase: 'fetching', fetched: rows.size, pages });
    if (!result.hasMore) break;
    if (page === 5 || rows.size >= limit) { partial(pages); break; }
  }
  // A tail slice does not prove a complete catalog even at the final page.
  if (first > 1 && pages) partial(pages);
  return [...rows.values()];
}
