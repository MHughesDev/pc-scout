import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface AuditDocuments { directory: string; budget?: number }

export function documentCounts(db: DatabaseSync, count: number, options?: AuditDocuments) {
  const result = { unchecked: count, linked: 0, missing: 0, mismatch: 0, invalid: 0, deferred: 0 };
  if (!options) return result;
  const { directory, budget = 50_000_000 } = options;
  if (!isAbsolute(directory) || !lstatSync(directory).isDirectory() ||
      !Number.isSafeInteger(budget) || budget < 0 || budget > 50_000_000) throw Error('Invalid audit options');
  if (!count) return result;
  let remaining = budget;
  const buffer = Buffer.alloc(64 * 1024);
  function check(digest: unknown) {
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return 'invalid';
    if (!remaining) return 'deferred';
    const path = join(directory, digest + '.proof');
    try {
      if (!lstatSync(path).isFile()) return 'invalid';
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size < 1 || stat.size > 5_000_000) return 'invalid';
        if (stat.size > remaining) return 'deferred';
        remaining -= stat.size;
        const hash = createHash('sha256');
        for (let left = stat.size; left > 0;) {
          const read = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
          if (!read) return 'invalid';
          hash.update(buffer.subarray(0, read));
          left -= read;
        }
        const end = fstatSync(fd);
        if (stat.size !== end.size || stat.mtimeMs !== end.mtimeMs) return 'invalid';
        return hash.digest('hex') === digest ? 'linked' : 'mismatch';
      } finally { closeSync(fd); }
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'; }
  }
  // Count linkage independently, including unreconciled and orphaned proofs.
  for (const row of db.prepare('SELECT digest FROM valuation_settlements_v1 ORDER BY observation_id').iterate()) {
    result[check(row.digest)]++;
    result.unchecked--;
  }
  return result;
}
