import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../inventory/database.js';
import { ValuationInputs } from './inputs.js';

const file = process.argv[2];
if (!file || process.argv.length !== 3 || !statSync(file).isFile() || statSync(file).size > 2_000_000) {
  throw new Error('Supply one valuation evidence JSON file up to 2 MB');
}
const db = openDatabase(process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite'));
try {
  const inputs = new ValuationInputs(db);
  console.log(JSON.stringify(inputs.record(JSON.parse(readFileSync(file, 'utf8')))));
} finally {
  db.close();
}
