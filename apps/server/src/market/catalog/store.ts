import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { directory } from '../refresh.mjs';
import { bundleCatalog, parseCatalog, type CatalogRelease } from './parse.js';

export const catalogFolder = (root = directory()) => join(root, 'catalog');
const name = /^\d{4}-\d{2}-\d{2}\.json$/;
const limit = 31;

// A single short transaction coordinates both network reservations and file
// publication. Never keep the lock open during downloads. No inventory writes.
export function exclusive<T>(folder: string, execute: (db: DatabaseSync) => T) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, '.catalog.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    const result = execute(db);
    db.exec('COMMIT');
    return result;
  } finally { db.close(); }
}

export function reserveDownload(folder = catalogFolder(), now = Date.now()) {
  return exclusive(folder, db => {
    db.exec('CREATE TABLE IF NOT EXISTS daily (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL) STRICT');
    const date = new Date(now).toISOString().slice(0, 10);
    return db.prepare(`INSERT INTO daily VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET day=excluded.day WHERE daily.day < excluded.day`).run(date).changes === 1;
  });
}

function release(bytes: Uint8Array, sha256: string, count: number, now: number) {
  const parsed = parseCatalog(bytes, sha256, now);
  if (!parsed.rows.length || parsed.rows.length + parsed.excluded !== count) {
    throw new Error('Incomplete daily price catalog');
  }
  return parsed;
}

function read(folder: string, file: string, now: number) {
  const path = join(folder, file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1_500_000) throw new Error('Invalid catalog file');
  const { sha256, count, csv } = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof csv !== 'string' || typeof sha256 !== 'string') throw new Error('Invalid catalog fields');
  const bytes = Buffer.from(csv, 'base64');
  if (bytes.toString('base64') !== csv) throw new Error('Invalid catalog bytes');
  const data = release(bytes, sha256, count, now);
  if (file !== data.date + '.json') throw new Error('Catalog date mismatch');
  return data;
}

export function installCatalog(bytes: Uint8Array, sha256: string, count: number,
  folder = catalogFolder(), now = Date.now()) {
  const { date, rows, excluded } = release(bytes, sha256, count, now);
  const bundle = bundleCatalog();
  if (date < bundle.date) throw new Error('Obsolete daily price catalog');
  const file = date + '.json';
  const path = join(folder, file);
  const contents = JSON.stringify({ sha256, count, csv: Buffer.from(bytes).toString('base64') });
  return exclusive(folder, () => {
    // One immutable slot per UTC day. Publisher corrections need explicit
    // review. A crash between rename and commit is safe to replay.
    const prior = date === bundle.date ? bundle : existsSync(path) ? read(folder, file, now) : null;
    if (prior) {
      if (prior.sha256 !== sha256) throw new Error('Conflicting daily price catalog');
      return { date, added: 0, excluded };
    }
    const temp = join(folder, '.pending-' + randomUUID());
    try {
      writeFileSync(temp, contents, { flag: 'wx', flush: true, mode: 0o600 });
      renameSync(temp, path);
    } finally { rmSync(temp, { force: true }); }
    return { date, added: rows.length, excluded };
  });
}

export function loadCatalog(folder: string | null = catalogFolder(), now = Date.now()) {
  const bundle = bundleCatalog();
  const days: CatalogRelease[] = [];
  let ignored = 0, omitted = 0;
  if (folder && existsSync(folder)) {
    const files = readdirSync(folder).filter(f => name.test(f)).sort().reverse();
    for (const file of files.slice(0, limit * 2)) {
      if (days.length === limit) break;
      try {
        const data = read(folder, file, now);
        if (data.date <= bundle.date) { ignored++; continue; }
        days.push(data);
      } catch { ignored++; }
    }
    omitted = files.length - ignored - days.length;
  }
  days.push(bundle);
  return { days, ignored, omitted };
}
