import { calendarInputs, classify, type Manifest } from './calendar/index.js';
import { dayMs } from './daily-state.js';

interface Timing {
  attempted: number | null;
  next: number;
  retryAfter: number | null;
  publisherBusyUntil?: number | null;
  lastVerified?: number | null;
  succeeded?: number | null;
  attemptedDay?: string | null;
}

const utc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** PC-159 owns gap semantics. Apply only the narrower automatic dispatch
 * and clock constraints here. A permission comes from explicit CLI selection. */
export function recoveryPlan(manifest: Manifest, schedule: Timing, now: number) {
  const calendar = classify(manifest, now);
  const today = utc(now);
  const clocks = [schedule.attempted, schedule.succeeded, schedule.lastVerified];
  const invalidSchedule = !Number.isSafeInteger(schedule.next) ||
    [schedule.next, schedule.retryAfter, schedule.publisherBusyUntil].some(t =>
      t != null && (!Number.isSafeInteger(t) || t < 0));
  const paused = calendar.incomplete ? 'incomplete_manifest'
    : invalidSchedule ? 'invalid_schedule'
    : clocks.some(t => t != null && (!Number.isSafeInteger(t) || t > now || t < 0)) ||
      (schedule.attemptedDay && schedule.attemptedDay > today) ? 'clock_reversal'
    : (schedule.retryAfter ?? 0) > now ? 'publisher_cooldown'
    : (schedule.publisherBusyUntil ?? 0) > now ? 'publisher_busy'
    : schedule.next > now ? 'not_due' : null;
  // The publisher might have advanced beyond the last local edition.
  // Bound automatic work against today's UTC week as well as its index.
  const monday = Math.floor(now / dayMs) * dayMs - ((new Date(now).getUTCDay() + 6) % 7) * dayMs;
  const eligible = calendar.candidates.filter(item => {
    if (manifest.source === 'weekly') return !!item.week && Date.parse(item.from) >= monday - 26 * 7 * dayMs;
    return manifest.source === 'identifiers' && item.from === today && manifest.through === today;
  }).sort((a, b) => b.from.localeCompare(a.from));
  const queue = paused ? [] : eligible.slice(0, manifest.source === 'weekly' ? 3 : 1);
  const lost = calendar.intervals.filter(item => item.kind === 'overwritten' || item.kind === 'outside_window');
  return {
    source: manifest.source, asOf: now, queue, due: queue.length, deferred: calendar.candidates.length - queue.length,
    reason: paused ?? (queue.length ? null : calendar.candidates.length ? 'outside_dispatch_window' : 'no_candidate'),
    lost, intervals: calendar.intervals, remaining: eligible.length - queue.length, next: schedule.next,
    incomplete: calendar.incomplete,
  };
}

export function recoveryInput(root: string, source: Manifest['source'], now: number) {
  const manifest = calendarInputs(root, now).find(item => item.source === source);
  if (!manifest) throw new Error('Missing publication calendar');
  return manifest;
}

/** Count only queued editions confirmed in an independent local reread.
 * An edition date is never extrapolated to seven days of priced cells. */
export function recoveredDates(before: Manifest, after: Manifest, plan: ReturnType<typeof recoveryPlan>, now: number) {
  if (before.source !== after.source || after.source !== plan.source || now < plan.asOf ||
    classify(after, now).incomplete) return [];
  const previous = new Set(before.editions.map(e => e.date));
  const accepted = new Set(after.editions.map(e => e.date));
  return plan.queue.map(item => item.from).filter(date => !previous.has(date) && accepted.has(date));
}
