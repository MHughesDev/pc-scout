import { setTimeout as wait } from 'node:timers/promises';
import { retailAllowed } from '@pc-scout/providers';
import { read } from '../catalog/download.js';
import { catalogFolder } from '../catalog/store.js';
import { runDaily, type DailyOptions } from '../daily-refresh.js';
import { categories, check, host, limit, parseSeries, publication, source, type Series } from './release.js';
import { historiesFolder, installHistories } from './store.js';

// No merchant requests, URL discovery, redirects or retries. Rate-limit even
// successful responses. Waiting and network work occur outside SQLite locks.
export async function downloadHistories(request: typeof fetch, now: () => number, signal: AbortSignal,
  pause: () => Promise<void> = () => wait(2000, undefined, { signal })) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const policy = decoder.decode(await read(request, signal, host + '/robots.txt', 'Policy', 'text/plain', 512_000));
  for (const category of categories) {
    const { page, csv } = source(category);
    check(retailAllowed(policy, new URL(page)) && retailAllowed(policy, new URL(csv)), 'robots permission');
  }
  const series: Series[] = [];
  for (const category of categories) {
    const { page, csv } = source(category);
    await pause();
    const meta = publication(category, decoder.decode(await read(request, signal, page,
      category + ' publication', 'text/html', 2 * 1024 * 1024)), now());
    check(!series.length || meta.through === series[0]!.through, 'mixed release days');
    await pause();
    const bytes = await read(request, signal, csv, category + ' observations', 'text/csv', limit);
    series.push(parseSeries(category, bytes, meta, now()));
  }
  return series;
}

export function refreshHistories(options: DailyOptions = {}) {
  return runDaily(historiesFolder(options.root), options, async (request, now, guard) => {
    const deadline = AbortSignal.timeout(180_000);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const series = await downloadHistories(request, now, signal);
    return installHistories(series, options.root, now, db => { signal.throwIfAborted(); guard(db); });
  }, catalogFolder(options.root), 'histories');
}
