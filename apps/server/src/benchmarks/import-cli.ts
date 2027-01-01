import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../inventory/database.js';
import { BenchmarkLibrary } from './library.js';

const input = process.argv[2];
if (!input || process.argv.length !== 3 || !statSync(input).isFile() || statSync(input).size > 2_000_000) {
  throw new Error('Supply one benchmark JSON array up to 2 MB');
}
const file = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite');
if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('Expected an existing local inventory');
const records: unknown = JSON.parse(readFileSync(input, 'utf8'));
const db = openDatabase(file);
try {
  console.log(JSON.stringify(new BenchmarkLibrary(db).record(records)));
} finally { db.close(); }
