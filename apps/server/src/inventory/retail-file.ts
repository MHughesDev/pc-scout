import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from './ledger.js';
import { observation } from './observation.js';
import { prepareRetailImport, retailArguments, RetailImportError } from './retail-import.js';

const limit = 8 * 1024 * 1024;

export function readRetailFile(path: string) {
  if (!statSync(path).isFile()) throw new RetailImportError('local_file');
  const fd = openSync(path, 'r');
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || !file.size || file.size > limit) throw new RetailImportError('file_size');
    const buffer = Buffer.alloc(file.size + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const n = readSync(fd, buffer, bytes, buffer.length - bytes, null);
      if (!n) break;
      bytes += n;
    }
    if (bytes !== file.size) throw new RetailImportError('file_changed');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytes));
  } finally { closeSync(fd); }
}

type Prepared = ReturnType<typeof prepareRetailImport>;
type CheckPrevious = (row: Prepared['rows'][number], previous: NonNullable<ReturnType<typeof observation>>['snapshot']) => void;

// Called under the ledger's writer lock, before any inserts. Use the retained
// allowlisted snapshots for comparison, never a digest of the original file.
function verifyIdentity(file: string, prepared: Prepared, checkPrevious?: CheckPrevious) {
  const { run, id, rows } = prepared;
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    if (reader.prepare('SELECT 1 FROM runs WHERE id = ?').get(run.id)) {
      const previous = reader.prepare(
        'SELECT o.external_id, s.snapshot FROM observations s JOIN offers o ON o.id = s.offer_id WHERE s.run_id = ?'
      ).all(run.id);
      const snapshots = new Map(previous.map(row => [row.external_id, row.snapshot]));
      if (snapshots.size !== rows.length || rows.some(row =>
        snapshots.get(row.externalId) !== JSON.stringify(observation(row)!.snapshot))) {
        throw new RetailImportError('conflicting_snapshot');
      }
      return;
    }
    const existing = reader.prepare(
      'SELECT s.kind, s.snapshot FROM offers o JOIN observations s ON s.id = o.latest WHERE o.provider = ? AND o.external_id = ?'
    );
    for (const row of rows) {
      const prior = existing.get(id, row.externalId);
      if (prior && prior.kind !== run.kind) throw new RetailImportError('changed_kind');
      if (prior && checkPrevious) checkPrevious(row, JSON.parse(String(prior.snapshot)));
    }
  } finally { reader.close(); }
}

export function importRetailFile(args: string[], database?: string) {
  const { file, scope, apply } = retailArguments(args);
  return saveRetailImport(prepareRetailImport(scope, readRetailFile(file)), apply, database);
}

// Source-specific file readers can reuse the same immutable batch and optional
// identity checks inside the writer lock. Preview never opens a database.
export function saveRetailImport(prepared: Prepared, apply: boolean,
  database = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite'), checkPrevious?: CheckPrevious,
  beforeWrite?: () => void) {
  const { id, run, rows } = prepared;
  const report = { id, kind: run.kind, observedAt: new Date(run.startedMs).toISOString(), accepted: rows.length };
  if (!apply) return { ...report, status: 'no writes', observed: 0 };
  if (database === ':memory:' || !database) throw new RetailImportError('persistent_database');
  const ledger = new Ledger(database, new Set([id]));
  try {
    const result = ledger.record(run, () => {
      verifyIdentity(database, prepared, checkPrevious);
      beforeWrite?.(); // Recheck time-limited authorization after acquiring the writer lock.
    });
    return { ...report, ...result };
  } finally { ledger.close(); }
}
