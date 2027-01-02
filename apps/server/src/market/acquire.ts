import { isAbsolute } from 'node:path';
import { AutomaticMarket } from './automatic.js';
import { loadCatalog } from './catalog/store.js';
import { publicationFolder, publicationPeer, refreshDaily, type Publisher } from './daily-refresh.js';
import { dailyStatus, dayMs } from './daily-state.js';
import { refreshHistories } from './histories/refresh.js';
import { historiesFolder, loadHistories } from './histories/store.js';
import { identifierStatus, refreshSellerIds } from './storage/identifiers.js';
import { recoveryInput, recoveryPlan, recoveredDates } from './recovery-plan.js';
import { directory, loadWeeks, refreshWeek } from './refresh.mjs';
import { scheduleStore, weeklyStatus } from './schedule.js';
import { loadStorage } from './storage/store.js';

// Selection is explicit even when a server in the same account uses auto flags.
// Never infer approval for a new publication from an old scheduled command.
const channels = ['catalog', 'storage', 'identifiers', 'histories', 'weekly'] as const;
type Channel = typeof channels[number];
export interface Plan { action: 'status' | 'run' | 'watch' | 'recovery-plan' | 'recover'; sources: Channel[] }
export function selection(args: string[]): Plan | undefined {
  if (!args.length || (args.length === 1 && args[0] === '--status')) {
    return { action: 'status', sources: [...channels] };
  }
  const m = args.length === 1 && /^--(run|watch|status|recovery-plan|recover)=([a-z]+(?:,[a-z]+)*)$/.exec(args[0]!);
  if (!m) return;
  const requested = new Set(m[2]!.split(','));
  const sources = channels.filter(source => requested.has(source));
  if (!sources.length || sources.length !== m[2]!.split(',').length) return;
  return { action: m[1] as Plan['action'], sources };
}

interface Options { root?: string; now?: () => number; request?: typeof fetch; signal?: AbortSignal }
type Context = Required<Options>;

function dailyCoverage(source: Publisher, root: string, now: number) {
  const folder = publicationFolder(source, root);
  const schedule = dailyStatus(folder, now, publicationPeer(source, folder));
  if (source === 'catalog') {
    const { days, ignored, omitted } = loadCatalog(folder, now);
    return { schedule, unit: 'dated_catalog_asks', through: days[0]!.date, days: days.length,
      observations: days.reduce((n, d) => n + d.rows.length, 0), ignored, omitted };
  }
  const { meta, dates, rows } = loadStorage(folder);
  return { schedule, unit: 'dated_storage_asks', through: meta.through, days: dates.length,
    observations: rows.length, ignored: 0, omitted: 0 };
}

function coverage(source: Channel, root: string, now: number) {
  if (source === 'identifiers') {
    const { day, eligible, resolved, distinct, conflicting, withheld, ready, due, collected, published, ...schedule } =
      identifierStatus(root, now);
    return { schedule, through: day, eligible, distinct, conflicting, withheld, ready, due, collected, published,
      unit: 'seller_identified_rows', observations: resolved };
  }
  if (source === 'histories') {
    const { date, observations, groups, discovery, duplicates, conflicts, missingMethod, raw, collected } =
      loadHistories(root, now);
    const schedule = dailyStatus(historiesFolder(root), now, publicationFolder('catalog', root));
    return { schedule, through: date, unit: 'priced_group_days', observations, groups, raw,
      discovery, duplicates, conflicts, missingMethod, collected };
  }
  if (source !== 'weekly') return dailyCoverage(source, root, now);
  const { weeks, ignored, retention } = loadWeeks(root);
  let observations = 0;
  for (const { rows } of weeks) for (const row of rows) {
    for (const [low] of row[9]) if (low !== null) observations++;
  }
  return { schedule: weeklyStatus(root, now), unit: 'daily_lows', through: weeks.at(-1)!.to,
    observations, weeks: weeks.length, ignored, omitted: retention.omitted };
}

async function weekly({ root, now, request, signal }: Context) {
  const store = scheduleStore(root);
  let claimed = false;
  // Observe this invocation's atomic claim. Another process may have run
  // between reading the due time and attempting the claim.
  const worker = new AutomaticMarket({ ...store, claim: at => (claimed = store.claim(at)) }, root, request, now);
  let closing: Promise<void> | undefined;
  const stop = () => { closing ??= worker.close(); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    await worker.tick();
    signal.throwIfAborted();
    if (!claimed) return { status: 'deferred' };
    const result = worker.status();
    const status = result.state === 'updated' || result.state === 'current'
      ? (result.cached ? 'cached' : 'checked') : 'failed';
    // A replaced week may contain corrections. Count releases, never infer
    // how many new prices they added by subtracting two bounded views.
    return { status, installedWeeks: result.installed };
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await closing;
  }
}

async function check(source: Channel, context: Context) {
  if (source === 'weekly') return weekly(context);
  const result = source === 'identifiers' ? await refreshSellerIds(context)
    : source === 'histories' ? await refreshHistories(context) : await refreshDaily(source, context);
  return !('added' in result) ? { status: 'deferred' } : { status: result.status, added: result.added };
}

/** Narrow the normal weekly budget to the calendar's exact confirmed gaps.
 * Discovery pins one revision, then each installation reuses the normal
 * weekly policy, file checks, locking and interrupted-rename handling. */
async function recoverWeeks(plan: ReturnType<typeof recoveryPlan>, { root, now, request, signal }: Context) {
  const at = now();
  const store = scheduleStore(root);
  let claimed = false, installed = 0, processed = 0, wire = 0;
  let revision: string | undefined;
  let cached = false;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const guard = () => {
    deadline.throwIfAborted();
    const time = now();
    if (time < at || Math.floor(time / dayMs) !== Math.floor(at / dayMs)
      || store.read(time).attempted !== at) throw new Error('Superseded recovery');
  };
  const limited: typeof fetch = async (url, init) => {
    guard();
    if (++wire > 34) throw new Error('Weekly recovery budget');
    return request(url, { ...init, signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline });
  };
  try {
    deadline.throwIfAborted();
    if (at < plan.asOf || Math.floor(at / dayMs) !== Math.floor(plan.asOf / dayMs) || !store.claim(at)) {
      return { status: 'deferred' };
    }
    claimed = true;
    for (const item of plan.queue) {
      guard();
      if (!item.week || processed >= 3) throw new Error('Invalid recovery candidate');
      const result = await refreshWeek({ folder: root, week: item.week, revision, request: limited, now });
      guard();
      if (result.week !== item.week || (revision && result.revision !== revision)) throw new Error('Changed revision');
      revision = result.revision;
      cached ||= result.cached;
      processed++;
      if (result.changed) installed++;
      store.progress(at, installed, plan.remaining + plan.queue.length - processed);
    }
    // A peer that installed the same edition first provided no new evidence
    // for this worker. Do not move the successful verification timestamp.
    store.finish(at, now(), cached ? 'cached' : installed ? 'success' : 'interrupted', plan.remaining);
    return { status: cached ? 'cached' : installed ? 'checked' : 'deferred', installedWeeks: installed };
  } catch (error) {
    if (!claimed) throw error;
    const status = deadline.aborted ? 'interrupted' : 'failed';
    store.finish(at, Math.max(at, now()), status, plan.remaining + plan.queue.length - processed);
    // Reconcile the first installations even if a subsequent edition failed.
    return { status, installedWeeks: installed };
  } finally { store.close(); }
}

async function recover(source: Channel, action: Plan['action'], context: Context) {
  const { root, now, signal } = context;
  const at = now();
  const manifest = recoveryInput(root, source, at);
  const local = coverage(source, root, at);
  const recovery = recoveryPlan(manifest, local.schedule, at);
  const report = { source, ...local, recovery, newlyVisibleDates: [] as string[] };
  if (action === 'recovery-plan') return { ...report, status: 'local' };
  if (signal.aborted) return { ...report, status: 'interrupted' };
  const time = now();
  if (!recovery.due || time < at || Math.floor(time / dayMs) !== Math.floor(at / dayMs)) {
    return { ...report, status: 'deferred' };
  }
  const result = source === 'weekly' ? await recoverWeeks(recovery, context) :
    source === 'identifiers' && 'ready' in local && local.ready ? await check(source, context) :
    { status: 'deferred' };
  const end = now();
  const after = recoveryInput(root, source, end);
  const newlyVisibleDates = recoveredDates(manifest, after, recovery, end);
  return { source, ...result, ...coverage(source, root, end), recovery, newlyVisibleDates };
}

async function visit(source: Channel, action: Plan['action'], context: Context) {
  const { root, now, signal } = context;
  try {
    if (action === 'recover' || action === 'recovery-plan') return await recover(source, action, context);
    const local = coverage(source, root, now());
    if (action === 'status') return { source, status: 'local', ...local };
    if (signal.aborted) return { source, status: 'interrupted', ...local };
    if ('ready' in local && !local.ready) {
      return { source, status: 'deferred', reason: 'awaiting_storage_day', ...local };
    }
    if (local.schedule.next > now()) {
      const reason = local.schedule.retryAfter ? 'publisher_cooldown'
        : 'publisherBusyUntil' in local.schedule && local.schedule.publisherBusyUntil ? 'publisher_busy' : 'not_due';
      return { source, status: 'deferred', reason, ...local };
    }
    const outcome = await check(source, context);
    return { source, ...outcome, ...coverage(source, root, now()) };
  } catch {
    // Remote errors may contain response bodies. Return only local evidence.
    let local: ReturnType<typeof coverage> | undefined;
    try { local = coverage(source, root, now()); } catch { /* corrupt or inaccessible */ }
    return { source, status: signal.aborted ? 'interrupted' : 'failed', ...local, schedule: local?.schedule };
  }
}

/** One bounded pass. Each channel owns its durable reservation, validators
 * and cooldown. A refusal never substitutes an unrelated publication. */
export async function acquire(plan: Plan, options: Options = {}) {
  const { root = directory(), request = fetch, now = Date.now } = options;
  if (!isAbsolute(root) || /^[\\/]{2}/.test(root)) throw new Error('Require an absolute local archive path');
  const deadline = AbortSignal.timeout(480_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const reports = [];
  for (const source of plan.sources) {
    let requests = 0, responses2xx = 0;
    const measured: typeof fetch = async (url, init) => {
      requests++;
      const response = await request(url, init);
      if (response.ok) responses2xx++;
      return response;
    };
    const report = await visit(source, plan.action, { root, request: measured, now, signal });
    reports.push({ ...report, requests, responses2xx });
  }
  return { at: now(), action: plan.action, reports,
    ok: reports.every(row => row.status !== 'failed' && row.status !== 'interrupted') };
}

export function wakeIn(reports: Awaited<ReturnType<typeof acquire>>['reports'], now: number) {
  // Avoid a hot loop on a corrupt archive, stale lease or local clock change.
  return Math.max(60_000, Math.min(3_600_000, ...reports.map(r =>
    'reason' in r && r.reason === 'awaiting_storage_day' ? 900_000 : (r.schedule?.next ?? now + 900_000) - now)));
}
