import { lstatSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { defaultRegistry, type ProviderRegistry } from '@pc-scout/providers';
import { INVENTORY_SCHEMA_VERSION } from '../inventory/database.js';
import { Ledger } from '../inventory/ledger.js';
import { requestLimits } from './queue.js';
import { CollectionWorker, scheduledEnabled } from './worker.js';

function parse(args: string[]) {
  const seen = new Set<string>();
  let file = '', jobs = 20, seconds = 120;
  for (const arg of args) {
    const key = arg.split('=', 1)[0]!;
    if (seen.has(key)) return;
    seen.add(key);
    if (arg === '--run') continue;
    if (arg.startsWith('--db=')) file = arg.slice(5);
    else if (/^--max-jobs=[1-9]\d{0,2}$/.test(arg)) jobs = Number(arg.slice(11));
    else if (/^--max-seconds=[1-9]\d{0,2}$/.test(arg)) seconds = Number(arg.slice(14));
    else return;
  }
  if (!seen.has('--run') || !isAbsolute(file) || /^[\\/]{2}/.test(file) || jobs > 100 || seconds > 600) return;
  return { file, jobs, seconds };
}

// Ledger normally creates and upgrades files. A scheduled command must not
// initialize a typo or migrate an old backup containing forgotten opt-ins.
function preflight(file: string) {
  const dbFile = lstatSync(file);
  if (!dbFile.isFile() || !dbFile.size || dbFile.nlink !== 1) return false;
  if (process.getuid) {
    const dir = statSync(dirname(file));
    if (dbFile.uid !== process.getuid() || dir.uid !== process.getuid() ||
        ((dbFile.mode | dir.mode) & 0o022) || ((dbFile.mode & 0o077) && (dir.mode & 0o077))) return false;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA user_version').get()?.user_version !== INVENTORY_SCHEMA_VERSION) return false;
    db.prepare('SELECT query, owner, lease_ms, next_ms FROM saved_searches LIMIT 0').all();
    db.prepare('SELECT search_id, run_id, retry_ms FROM saved_sources LIMIT 0').all();
    db.prepare('SELECT offer_id, observed_ms, snapshot FROM observations LIMIT 0').all();
    return true;
  } finally { db.close(); }
}

interface Options {
  signal?: AbortSignal;
  registry?: ProviderRegistry;
  now?: () => number;
}

/** One pass over work due now. No server, rate refresh, timers for future
 * windows or activation of saved filters. Only the caller supplies a stop signal. */
export async function collectDue(args: string[], options: Options = {}) {
  const config = parse(args);
  if (!config) return { error: 'invalid_arguments' } as const;
  if (!scheduledEnabled()) return { error: 'collection_disabled' } as const;
  let limits;
  try { limits = requestLimits(); }
  catch { return { error: 'invalid_limits' } as const; }
  try {
    if (!preflight(config.file)) return { error: 'database_refused' } as const;
  } catch { return { error: 'database_refused' } as const; }

  const { signal, now = Date.now, registry = defaultRegistry } = options;
  const sources = registry.enabled().filter(p => p.definition.hasLiveFetch).map(p => p.definition.id);
  const ledger = new Ledger(config.file, new Set(sources));
  try {
    // Count only this worker's transactions. Database-wide before/after
    // differences could incorrectly credit an overlapping process.
    const work = {
      reservations: 0, deferred: 0, completed: 0, empty: 0, partial: 0,
      disabled: 0, needsCredentials: 0, notApplicable: 0, failed: 0,
      replays: 0, observations: 0, rejected: 0,
    };
    const worker = new CollectionWorker(ledger.queue, {
      registry, limits, now, readFx: time => ledger.valuations.liveFx(time),
      onReserved: () => { work.reservations++; },
      onDeferred: () => { work.deferred++; },
      onCommit: ({ status, state, observed, rejected }) => {
        work.observations += observed;
        work.rejected += rejected;
        if (status === 'replay') { work.replays++; return; }
        switch (state) {
          case 'done':
            work.completed++;
            if (!observed) work.empty++;
            break;
          case 'partial': work.partial++; break;
          case 'disabled': work.disabled++; break;
          case 'needs_credentials': work.needsCredentials++; break;
          case 'not_applicable': work.notApplicable++; break;
          default: work.failed++;
        }
      },
    });
    let claimed = 0;
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      // The loop awaits the same pending tick and propagates write failures.
      void worker.stop().catch(() => {});
    };
    const timeout = setTimeout(stop, config.seconds * 1000);
    signal?.addEventListener('abort', stop);
    try {
      if (signal?.aborted) stop();
      while (!stopping && claimed < config.jobs && await worker.tick()) {
        claimed++;
        await setImmediate(); // Let signals and deadline timers interrupt even local-only jobs.
      }
      const reason = stopping ? (signal?.aborted ? 'cancelled' : 'deadline')
        : claimed === config.jobs ? 'limit' : 'idle';
      return { reason, claimed, work, schedules: ledger.queue.summary(now()) } as const;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', stop);
      await worker.stop();
    }
  } finally { ledger.close(); }
}
