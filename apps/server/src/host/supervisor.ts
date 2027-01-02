import { fork } from 'node:child_process';
import { closeSync, constants, lstatSync, openSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readProfile, type HostProfile } from './preflight.js';

const entry = fileURLToPath(import.meta.url);
const logLimit = 64 * 1024;
type Outcome = 'idle' | 'completed' | 'failed' | 'crashed' | 'hung' | 'stopped' | 'refused';
type Runner = (signal: AbortSignal) => Promise<Outcome>;

function secure(root: string, name: string) {
  const dir = lstatSync(root);
  if (!process.getuid || !dir.isDirectory() || realpathSync(root) !== root ||
      dir.uid !== process.getuid() || dir.mode & 0o077) throw Error('Private root required');
  const path = join(root, name);
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & 0o077)) {
    throw Error('Unsafe supervisor file');
  }
  return path;
}

// Kernel-owned SQLite locks expire on process death. Never break a lock on
// the basis of a timestamp. A surviving child holds its own independent lock.
async function exclusive<T>(roots: string[], names: string[], run: () => Promise<T>) {
  const held: DatabaseSync[] = [];
  try {
    for (const root of [...new Set(roots)].sort()) for (const name of names) {
      const path = secure(root, '.pc-' + name + '.sqlite');
      closeSync(openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
      const db = new DatabaseSync(path);
      held.push(db);
      db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
    }
    return await run();
  } finally { for (const db of held.reverse()) db.close(); }
}

export function withSupervisorsStopped<T>(profileRoots: string[], run: () => Promise<T>): Promise<T> {
  if (!profileRoots.length) throw Error('Missing supervisor roots');
  return exclusive(profileRoots, ['supervisor', 'child'], run);
}

export function recordCompletion(root: string, state: Outcome, now: number, delay: number) {
  const line = JSON.stringify({ state, completedAt: now, restartIn: delay }) + '\n';
  const log = secure(root, '.pc-passes.log');
  const before = lstatSync(log, { throwIfNoEntry: false })?.size ?? 0;
  if (before + Buffer.byteLength(line) > logLimit) renameSync(log, secure(root, '.pc-passes.previous'));
  writeFileSync(log, line, { mode: 0o600, flag: 'a' });
  const temp = secure(root, '.pc-beat.pending');
  writeFileSync(temp, line, { mode: 0o600 });
  renameSync(temp, secure(root, '.pc-beat.json'));
}

export function runPass(file: string, profile: HostProfile, signal: AbortSignal,
  deadline = profile.family === 'saved' ? 150_000 : 510_000, grace = 10_000): Promise<Outcome> {
  return new Promise(resolvePass => {
    if (signal.aborted) return resolvePass('stopped');
    const child = fork(entry, ['--child', file], {
      execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let killing: NodeJS.Timeout | undefined;
    let reason: Outcome | undefined;
    const terminate = (state: Outcome) => {
      if (reason) return;
      reason = state;
      child.kill('SIGTERM');
      killing = setTimeout(() => child.kill('SIGKILL'), grace);
    };
    const stop = () => terminate('stopped');
    const timeout = setTimeout(() => terminate('hung'), deadline);
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', () => terminate('crashed'));
    child.once('close', code => {
      clearTimeout(killing);
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
      resolvePass(reason ?? (code === 0 ? 'completed' : code === 3 ? 'idle' :
        code === 2 ? 'refused' : code === 1 ? 'failed' : 'crashed'));
    });
    // Bind the worker lock to the original root even if the profile is replaced.
    child.send({ root: profile.root, family: profile.family });
  });
}

export async function supervise(read: () => HostProfile, run: Runner, signal: AbortSignal,
  pause = (ms: number) => sleep(ms, undefined, { signal }).catch(() => signal.throwIfAborted())) {
  const initial = read();
  return exclusive([initial.root], ['supervisor'], async () => {
    await exclusive([initial.root], ['child'], async () => {});
    let failures = 0;
    while (!signal.aborted) {
      const current = read();
      if (initial.root !== current.root || initial.family !== current.family) throw Error('Profile replaced');
      const state = await run(signal);
      const success = state === 'idle' || state === 'completed';
      failures = success ? 0 : Math.min(6, failures + 1);
      const done = signal.aborted || state === 'refused' || state === 'stopped';
      const delay = done ? 0 : success ? (initial.family === 'publication' ? 900_000 : 300_000) :
        Math.min(300_000, 10_000 * 2 ** (failures - 1));
      recordCompletion(initial.root, state, Date.now(), delay);
      if (done) return state;
      try { await pause(delay); } catch (error) { if (!signal.aborted) throw error; }
    }
    return 'stopped' as const;
  });
}

async function childPass(file: string, signal: AbortSignal) {
  const expected = await new Promise<{root: string; family: string}>((accept, reject) => {
    if (!process.send) return reject(Error('Supervisor required'));
    process.once('message', accept);
    process.once('disconnect', () => reject(Error('Lost supervisor')));
  });
  const p = readProfile(file);
  if (p.root !== expected.root || p.family !== expected.family || signal.aborted) return 2;
  return exclusive([p.root], ['child'], async () => {
    if (p.family === 'saved') {
      const { collectDue } = await import('../saved/headless.js');
      const r = await collectDue(['--run', '--db=' + p.database], { signal });
      if (r.error) return 2;
      if (r.reason === 'cancelled' || r.reason === 'deadline' || r.work?.failed) return 1;
      return r.claimed ? 0 : 3;
    }
    const { selection, acquire } = await import('../market/acquire.js');
    const plan = selection(['--run=' + p.channels.join(',')]);
    if (!plan) return 2;
    const r = await acquire(plan, { root: p.root, signal });
    return !r.ok ? 1 : r.reports.some(row => row.requests > 0) ? 0 : 3;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === entry) {
  process.umask(0o077);
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const [, , mode, file] = process.argv;
  try {
    if (!file || process.argv.length !== 4) process.exitCode = 2;
    else if (mode === '--child' && process.connected) {
      process.on('disconnect', cancel);
      process.exitCode = await childPass(file, stop.signal);
      if (process.connected) process.disconnect();
    } else if (mode === '--supervise') {
      const p = readProfile(file);
      const state = await supervise(() => readProfile(file), signal => runPass(file, p, signal), stop.signal);
      process.exitCode = state === 'refused' ? 2 : 0;
    } else process.exitCode = 2;
  } catch {
    process.exitCode = 2;
    if (process.connected) process.disconnect();
  }
}
