import type { FastifyInstance } from 'fastify';
import { loadCatalog } from './catalog/store.js';
import { loadStorage } from './storage/store.js';
import { identifierSchedule, identifierStatus, refreshSellerIds } from './storage/identifiers.js';
import { publicationFolder, publicationPeer, refreshDaily, type Publisher } from './daily-refresh.js';
import { dailyStatus, dayMs } from './daily-state.js';

type DailySource = Publisher | 'identifiers';
export function dailyEnabled(source: DailySource, env = process.env) {
  const flag = { catalog: env.PC_SCOUT_CATALOG_AUTO, storage: env.PC_SCOUT_STORAGE_AUTO,
    identifiers: env.PC_SCOUT_STORAGE_IDS_AUTO }[source];
  return env.PC_SCOUT_MODE === 'live' && flag === '1';
}

function schedule(source: DailySource, root: string | null | undefined, now: number) {
  if (source === 'identifiers') return identifierSchedule(root, now);
  const folder = root === null ? null : publicationFolder(source, root);
  return dailyStatus(folder, now, publicationPeer(source, folder));
}

export class DailyWorker {
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private readonly stop = new AbortController();

  constructor(private readonly source: DailySource, private readonly root?: string,
    private readonly now = Date.now, private readonly request = fetch) {}

  start() {
    if (this.timer || this.stop.signal.aborted || !dailyEnabled(this.source)) return;
    const poll = async () => {
      try { await this.tick(); }
      catch { /* Failed attempts retain the reservation. Status is available on the local API. */ }
      if (!this.stop.signal.aborted) this.timer = setTimeout(poll, 60_000).unref();
    };
    this.timer = setTimeout(poll, 0).unref();
  }

  async tick() {
    if (this.pending || this.stop.signal.aborted || !dailyEnabled(this.source)) return;
    const at = this.now();
    if (schedule(this.source, this.root, at).next > at) return;
    const options = { root: this.root, request: this.request, now: this.now, signal: this.stop.signal };
    const task = this.source === 'identifiers' ? refreshSellerIds(options) : refreshDaily(this.source, options);
    this.pending = task.then(() => {}).finally(() => { this.pending = undefined; });
    await this.pending;
  }

  async close() {
    clearTimeout(this.timer);
    this.stop.abort();
    await this.pending?.catch(() => {});
  }
}

const utc = (at: number) => new Date(at).toISOString().slice(0, 10);

function gaps(dates: string[], now: number) {
  const missing = [];
  for (let i = 1; i < dates.length; i++) {
    const previous = Date.parse(dates[i]!);
    const following = Date.parse(dates[i - 1]!);
    if (following > previous + dayMs) {
      missing.push({ from: utc(previous + dayMs), through: utc(following - dayMs),
        days: (following - previous) / dayMs - 1 });
    }
  }
  const through = dates[0]!;
  const nextDay = Date.parse(through) + dayMs;
  const today = Math.floor(now / dayMs) * dayMs;
  const pending = today > nextDay ? { from: utc(nextDay), through: utc(today - dayMs),
    days: (today - nextDay) / dayMs } : null;
  return { through, from: dates.at(-1)!, days: dates.length, pending, missing };
}

/** A local read of validated releases only. Exclude the distant bundled date
 * if the bounded catalog view omitted any files. Never invent gap dates from
 * the distance to a bundle when intervening releases might be on disk. */
export function publicationHistory(source: Publisher, folder: string | null, now: number) {
  if (source === 'storage') {
    const archive = loadStorage(folder);
    return { ...gaps(archive.dates, now), published: archive.meta.published,
      collected: archive.meta.collected, incomplete: false, backfill: 'full_archive' as const };
  }
  const archive = loadCatalog(folder, now);
  const dates = archive.days.map(day => day.date);
  const incomplete = !!(archive.ignored || archive.omitted);
  if (incomplete && dates.length > 1) dates.pop();
  const history = gaps(dates, now);
  if (incomplete) {
    history.pending = null;
    history.missing = [];
  }
  return { ...history, published: null, collected: null, incomplete, backfill: 'latest_only' as const };
}

export function registerDaily(app: FastifyInstance, root?: string | null) {
  const workers = new Map<DailySource, DailyWorker>();
  if (root !== null) {
    for (const source of ['catalog', 'storage', 'identifiers'] as const) {
      if (dailyEnabled(source)) workers.set(source, new DailyWorker(source, root));
    }
  }
  if (workers.size) {
    app.addHook('onReady', async () => { for (const worker of workers.values()) worker.start(); });
    app.addHook('onClose', async () => { await Promise.all([...workers.values()].map(worker => worker.close())); });
  }
  app.get<{ Params: { source: DailySource } }>('/api/market/daily/:source', {
    schema: { params: { type: 'object', required: ['source'], properties: {
      source: { type: 'string', enum: ['catalog', 'storage', 'identifiers'] },
    } } },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { source } = req.params;
    const enabled = workers.has(source) && dailyEnabled(source);
    const now = Date.now();
    try {
      if (source === 'identifiers') {
        const status = identifierStatus(root, now);
        return { ...status, source, enabled, next: enabled ? status.next : null };
      }
      const folder = root === null ? null : publicationFolder(source, root);
      const status = schedule(source, root, now);
      return { ...status, source, enabled, next: enabled ? status.next : null,
        history: publicationHistory(source, folder, now) };
    } catch {
      return reply.code(503).send({ error: 'Check the private schedule and validated archive files' });
    }
  });
}
