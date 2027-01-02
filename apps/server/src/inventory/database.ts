import { trendSchema } from './trends/schema.js';
import { checkOpen } from './archive-guard.js';
import { alertsSchema } from '../alerts/schema.js';
import { DatabaseSync } from 'node:sqlite';
import { savedSchema } from '../saved/schema.js';
import { seedHardware } from './specifications.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { metricsSchema } from './metrics.js';

// Rehearsals replay these exact DDL statements on disposable historical fixtures.
export const inventoryMigrations = Object.freeze([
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
  `
  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    created_from INTEGER NOT NULL REFERENCES observations(id),
    identity TEXT NOT NULL CHECK(json_valid(identity))
  ) STRICT;
  CREATE TABLE product_keys (
    alias TEXT PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id)
  ) STRICT;
  CREATE INDEX product_keys_product ON product_keys(product_id);

  CREATE TABLE product_decisions (
    id INTEGER PRIMARY KEY,
    offer_id INTEGER NOT NULL REFERENCES offers(id),
    observation_id INTEGER NOT NULL REFERENCES observations(id),
    product_id INTEGER REFERENCES products(id),
    reason TEXT NOT NULL,
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    decided_ms INTEGER NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0, 1))
  ) STRICT;
  CREATE UNIQUE INDEX current_product_link ON product_decisions(offer_id) WHERE active = 1;
  CREATE INDEX product_members ON product_decisions(product_id, offer_id) WHERE active = 1;
  CREATE INDEX product_decision_history ON product_decisions(offer_id, id DESC);
  CREATE INDEX product_review ON product_decisions(id)
    WHERE active = 1 AND product_id IS NULL AND reason != 'operator_removed';
  `,
  `
  CREATE TABLE hardware_releases (
    version TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    loaded_ms INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE hardware_models (
    version TEXT NOT NULL REFERENCES hardware_releases(version),
    model_id TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),
    PRIMARY KEY(version, model_id)
  ) STRICT;
  CREATE TABLE product_specifications (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    field TEXT NOT NULL,
    value TEXT NOT NULL CHECK(json_valid(value)),
    source TEXT NOT NULL,
    license TEXT NOT NULL,
    verified_ms INTEGER NOT NULL,
    recorded_ms INTEGER NOT NULL,
    confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1),
    UNIQUE(product_id, field, value, source, license, verified_ms, confidence)
  ) STRICT;
  CREATE INDEX product_specs_read ON product_specifications(product_id, id);
  `,
  `
  CREATE TABLE provider_quality (
    run_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    requests INTEGER NOT NULL,
    cache_hits INTEGER NOT NULL,
    source_rows INTEGER NOT NULL,
    extraction_rejected INTEGER NOT NULL,
    duplicates INTEGER NOT NULL,
    capped INTEGER NOT NULL,
    raw_received INTEGER NOT NULL,
    normalization_rejected INTEGER NOT NULL,
    unavailable INTEGER NOT NULL,
    post_filtered INTEGER NOT NULL,
    matched INTEGER NOT NULL,
    layout_errors INTEGER NOT NULL,
    partial INTEGER NOT NULL CHECK(partial IN (0, 1)),
    unreconciled INTEGER NOT NULL CHECK(unreconciled IN (0, 1)),
    reasons TEXT NOT NULL CHECK(json_valid(reasons)),
    PRIMARY KEY (run_id, provider),
    FOREIGN KEY (run_id, provider) REFERENCES provider_runs(run_id, provider) ON DELETE CASCADE
  ) STRICT;
  `,
  `
  CREATE TABLE deletion_watermarks (
    entity TEXT PRIMARY KEY,
    high_id INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX history_expiry ON observations(observed_ms, id);
  CREATE INDEX decisions_by_observation ON product_decisions(observation_id);
  CREATE INDEX product_origin ON products(created_from);
  `,
  savedSchema,
  `
  -- Child key for retention/erasure. Every observation delete otherwise scans all offers.
  CREATE INDEX offers_latest ON offers(latest);
  -- Keep literal substring matching and SQLite's existing lower() semantics.
  -- A miss can now skip history snapshots entirely, including for upgraded rows.
  ALTER TABLE offers ADD COLUMN title_lower TEXT;
  UPDATE offers SET title_lower = (SELECT lower(title) FROM observations WHERE id = offers.latest);
  `,
  alertsSchema,
  metricsSchema,
  `
  -- Inspect the cached title in time order before looking up the offer and
  -- joining evidence. Keep provider-scoped and per-offer timeline keys small.
  DROP INDEX offers_seen;
  CREATE INDEX offers_seen ON offers(last_ms DESC, id DESC, title_lower);
  `,
  trendSchema,
]);

export const INVENTORY_SCHEMA_VERSION = inventoryMigrations.length;

export function inventoryVersion(db: DatabaseSync) {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (!Number.isInteger(version) || version < 0 || version > INVENTORY_SCHEMA_VERSION) {
    throw new Error('Unsupported inventory schema version');
  }
  return version;
}

/** A migration and its version marker are committed together, even after an interrupted upgrade. */
export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 1000');
    inventoryVersion(db); // Refuse a future schema before converting journal mode.
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    transaction(db, () => {
      const version = inventoryVersion(db); // Recheck under the writer lock.
      for (let i = version; i < inventoryMigrations.length; i++) {
        db.exec(inventoryMigrations[i]!);
        db.exec('PRAGMA user_version = ' + (i + 1));
      }
      if (file !== ':memory:') checkOpen(db);
      seedHardware(db);
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Preserve the original SQLite error for other callers. Only a failed
// BEGIN guarantees that none of this transaction's work has executed.
const busyAtBegin = new WeakSet<Error>();
export function writerUnavailable(error: unknown) {
  return error instanceof Error && busyAtBegin.has(error);
}

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  try { db.exec('BEGIN IMMEDIATE'); }
  catch (error) {
    if (error instanceof Error && Reflect.get(error, 'errcode') === 5) busyAtBegin.add(error);
    throw error;
  }
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
