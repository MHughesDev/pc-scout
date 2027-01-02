import { DatabaseSync } from 'node:sqlite';
import type { Listing } from '@pc-scout/core';
import { transaction } from './database.js';
import { observation } from './observation.js';
import type { CollectionRun, writeProfile } from './ledger.js';

type Profile = ReturnType<typeof writeProfile>;
type Entry = NonNullable<ReturnType<typeof observation>> & { externalId: string };
function counts() { return { normalized: 0, outOfScope: 0, invalid: 0, repeated: 0 }; }
type Counts = ReturnType<typeof counts>;

function project(source: string, eligible: boolean, kind: CollectionRun['kind'], row: Listing,
  cached: boolean, stats: Counts, timing?: Profile): Entry | undefined {
  stats.normalized++;
  if (!eligible || row.provider.id !== source || row.kind !== kind) { stats.outOfScope++; return; }
  if (cached) { stats.repeated++; return; }
  const before = timing ? performance.now() : 0;
  const result = observation(row);
  if (timing) timing.projectionMs += performance.now() - before;
  if (!result) { stats.invalid++; return; }
  return { ...result, externalId: row.externalId };
}

export function directRows(source: string, eligible: boolean, kind: CollectionRun['kind'],
  listings: Listing[], cached: boolean, timing?: Profile) {
  const stats = counts();
  function* read() {
    const seen = new Set<string>();
    for (const listing of listings) {
      const item = project(source, eligible, kind, listing, cached, stats, timing);
      if (!item) continue;
      if (seen.has(item.externalId)) { stats.repeated++; continue; }
      seen.add(item.externalId);
      yield item;
    }
  }
  return { stats, read };
}

/** A private SQLite temporary database is deleted on close. No durable
 * checkpoint or user table is visible until Ledger finishes the whole run. */
export class RunStage {
  private readonly db: DatabaseSync;
  private readonly insert;
  private readonly select;
  private readonly totals = new Map<string, Counts>();
  private closed = false;

  constructor(private readonly kind: CollectionRun['kind'], private readonly sources: ReadonlySet<string>,
    private readonly batch: number, private readonly profile?: Profile) {
    if (!Number.isSafeInteger(batch) || batch < 1 || batch > 500) throw new RangeError('Invalid staging batch');
    this.db = new DatabaseSync('');
    try {
      this.db.exec(`PRAGMA cache_size=-2048;
        PRAGMA page_size=4096;
        PRAGMA max_page_count=32768;
        CREATE TABLE stage (
          seq INTEGER PRIMARY KEY, source TEXT NOT NULL, external TEXT NOT NULL,
          observed INTEGER NOT NULL, snapshot TEXT NOT NULL, UNIQUE(source, external)
        ) STRICT;
        CREATE INDEX stream ON stage(source, seq)`);
      this.insert = this.db.prepare(`INSERT INTO stage(source, external, observed, snapshot) VALUES (?, ?, ?, ?)
        ON CONFLICT(source, external) DO NOTHING`);
      this.select = this.db.prepare('SELECT external, observed, snapshot FROM stage WHERE source=? ORDER BY seq');
    } catch (error) { this.close(); throw error; }
  }

  append(source: string, listings: Listing[]) {
    const eligible = this.sources.has(source);
    const stats = this.totals.get(source) ?? counts();
    this.totals.set(source, stats);
    try {
      for (let i = 0; i < listings.length; i += this.batch) {
        transaction(this.db, () => {
          for (let k = i; k < Math.min(listings.length, i + this.batch); k++) {
            const item = project(source, eligible, this.kind, listings[k]!, false, stats, this.profile);
            if (!item) continue;
            const encoded = JSON.stringify(item.snapshot);
            if (Buffer.byteLength(encoded) > 256 * 1024) throw new RangeError('Oversized staged observation');
            if (!this.insert.run(source, item.externalId, item.observedMs, encoded).changes) stats.repeated++;
          }
        });
      }
    } catch (error) { this.close(); throw error; }
  }

  rows(source: string, cached: boolean) {
    const stats = { ...(this.totals.get(source) ?? counts()) };
    const select = this.select;
    // The terminal provider outcome is authoritative even when a cached
    // response was discovered only after a previous clean batch.
    if (cached) {
      stats.invalid = 0;
      stats.repeated = stats.normalized - stats.outOfScope;
    }
    function* read(): Generator<Entry> {
      if (cached) return;
      for (const row of select.iterate(source)) {
        yield { externalId: String(row.external), observedMs: Number(row.observed),
          snapshot: JSON.parse(String(row.snapshot)) };
      }
    }
    return { stats, read };
  }

  bytes() {
    return Number(this.db.prepare('SELECT page_count * page_size n FROM pragma_page_count, pragma_page_size').get()!.n);
  }

  close() {
    if (!this.closed) this.db.close();
    this.closed = true;
  }
}
