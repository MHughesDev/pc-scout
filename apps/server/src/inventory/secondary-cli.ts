import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from './ledger.js';
import { prepareSecondary } from './secondary.js';

function read(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 5 * 1024 * 1024) throw new Error('Invalid file');
  return readFileSync(path, 'utf8');
}

function execute(args: string[]) {
  const apply = args.at(-1) === '--apply';
  if (apply) args.pop();
  if (args.length !== 1 && args.length !== 2) throw new Error('Invalid arguments');
  const { run, id, accepted, rejected } = prepareSecondary(JSON.parse(read(args[0]!)), args[1] ? read(args[1]) : undefined);
  const report = { id, accepted, rejected };
  if (!apply || !accepted || Object.keys(rejected).length) {
    if (apply) process.exitCode = 1;
    return { ...report, status: 'no writes' };
  }
  const file = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite');
  const ledger = new Ledger(file, new Set([id]));
  try { return { ...report, ...ledger.record(run) }; }
  finally { ledger.close(); }
}

try { console.log(JSON.stringify(execute(process.argv.slice(2)))); }
catch {
  console.error('Import failed. Check files, source permissions, metadata and database. See docs/SECONDARY.md.');
  process.exitCode = 1;
}
