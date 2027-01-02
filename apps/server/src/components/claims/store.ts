import { randomUUID, createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertScope, type Scope } from './scope.js';
import { stage, type Edition } from './stage.js';

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export function bounded(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw Error('invalid-file');
    const buf = Buffer.alloc(stat.size + 1);
    let offset = 0, n;
    while (offset < buf.length && (n = readSync(fd, buf, offset, buf.length - offset, null))) offset += n;
    if (offset !== stat.size) throw Error('file-changed');
    return new TextDecoder('utf8', { fatal: true }).decode(buf.subarray(0, offset));
  } finally { closeSync(fd); }
}

export function replace(path: string, data: string) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

type Pointer = { active: string | null; previous: string | null };
function pointer(dir: string): Pointer {
  try {
    const p: Pointer = JSON.parse(bounded(join(dir, 'current.json'), 512));
    if (![p.active, p.previous].every(id => id === null || (typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)))) {
      throw Error('invalid-pointer');
    }
    return p;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { active: null, previous: null };
    throw e;
  }
}
function read(dir: string, id: string) {
  const data = bounded(join(dir, id + '.json'), 12_000_000);
  if (hash(data) !== id) throw Error('edition-damaged');
  const edition = JSON.parse(data) as Edition;
  if (edition.parser !== 'pc-83.v1') throw Error('unknown-edition');
  return edition;
}
export function current(dir: string, now: number) {
  const { active } = pointer(dir);
  if (!active) return null;
  const edition = read(dir, active);
  assertScope(edition.scope, now);
  return { active, edition };
}
export function preview(dir: string, scope: Scope, tsv: string, now: number) {
  const prior = pointer(dir);
  const { edition, ...metrics } = stage(scope, tsv, now, prior.active ? read(dir, prior.active) : undefined);
  const data = JSON.stringify(edition);
  if (Buffer.byteLength(data) > 12_000_000) throw Error('edition-too-large');
  const candidate = hash(data);
  return { ...prior, candidate, ...metrics };
}
export function locked<T>(dir: string, run: () => T) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, '.publish-lock');
  mkdirSync(lock, { mode: 0o700 });
  try { return run(); } finally { rmSync(lock, { recursive: true }); }
}
export function publish(dir: string, scope: Scope, tsv: string, now: number,
  expected: Pick<ReturnType<typeof preview>, 'candidate' | 'active'>) {
  return locked(dir, () => {
    const p = pointer(dir);
    const { edition, totals } = stage(scope, tsv, now, p.active ? read(dir,p.active) : undefined);
    const data = JSON.stringify(edition);
    const active = hash(data);
    if (active !== expected.candidate || p.active !== expected.active) throw Error('stale-preview');
    if (!totals.accepted || totals.rejected || totals.deferred || Buffer.byteLength(data) > 12_000_000) {
      throw Error('incomplete-edition');
    }
    if (p.active === active) { read(dir, active); return p; }
    replace(join(dir, active + '.json'), data);
    read(dir, active);
    const next = { active, previous: p.active };
    replace(join(dir, 'current.json'), JSON.stringify(next));
    return next;
  });
}
export function rollback(dir: string, expected: string, now: number) {
  return locked(dir, () => {
    const p = pointer(dir);
    if (p.active !== expected || !p.previous) throw Error('unavailable-rollback');
    assertScope(read(dir, p.previous).scope, now);
    const next = { active: p.previous, previous: p.active };
    replace(join(dir,'current.json'), JSON.stringify(next));
    return next;
  });
}
