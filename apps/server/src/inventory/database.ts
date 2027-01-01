import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const migrations = [
  `
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    started_ms INTEGER NOT NULL,
    finished_ms INTEGER NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('completed', 'error')),
    kind TEXT NOT NULL CHECK(kind IN ('pc', 'part')),
    parser_version INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE provider_runs (
    run_id TEXT NOT NULL REFERENCES runs(id),
    provider TEXT NOT NULL,
    state TEXT NOT NULL,
    pages INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL,
    normalized INTEGER NOT NULL,
    observed INTEGER NOT NULL,
    rejected INTEGER NOT NULL,
    repeated INTEGER NOT NULL,
    PRIMARY KEY (run_id, provider)
  ) STRICT;
  CREATE INDEX provider_runs_lookup ON provider_runs(provider, run_id);

  CREATE TABLE offers (
    id INTEGER PRIMARY KEY,
    provider TEXT NOT NULL,
    external_id TEXT NOT NULL,
    first_ms INTEGER NOT NULL,
    last_ms INTEGER NOT NULL,
    latest INTEGER REFERENCES observations(id),
    UNIQUE(provider, external_id)
  ) STRICT;
  CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC);
  CREATE INDEX offers_source_seen ON offers(provider, last_ms DESC, id DESC);

  CREATE TABLE observations (
    id INTEGER PRIMARY KEY,
    offer_id INTEGER NOT NULL REFERENCES offers(id),
    run_id TEXT NOT NULL REFERENCES runs(id),
    observed_ms INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    category TEXT,
    condition TEXT,
    format TEXT NOT NULL,
    amount REAL NOT NULL CHECK(amount >= 0),
    currency TEXT NOT NULL CHECK(length(currency) = 3),
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    UNIQUE(offer_id, run_id)
  ) STRICT;
  CREATE INDEX observation_timeline ON observations(offer_id, observed_ms DESC, id DESC);
  CREATE INDEX observation_run ON observations(run_id);
  CREATE INDEX runs_recent ON runs(finished_ms DESC, id DESC);
  `,
];

/** A migration and its version marker are committed together, even after an interrupted upgrade. */
export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL;');
    transaction(db, () => {
      const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
      if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
        throw new Error('Unsupported inventory schema version');
      }
      for (let i = version; i < migrations.length; i++) {
        db.exec(migrations[i]!);
        db.exec('PRAGMA user_version = ' + (i + 1));
      }
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
