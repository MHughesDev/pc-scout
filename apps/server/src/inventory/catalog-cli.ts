import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database.js';
import { applyCorrection, previewCorrection, type Correction } from './corrections.js';
import { Ledger } from './ledger.js';
import type { ProductCatalog } from './catalog.js';

function id(raw?: string) {
  if (!raw || !/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new RangeError('Expected a positive integer');
  }
  return Number(raw);
}

function execute(catalog: ProductCatalog, [command, ...args]: string[]) {
  const [a, b, c] = args;
  const after = (raw?: string) => raw === undefined ? 0 : id(raw);
  if (args.length <= 1) {
    if (command === 'review') return catalog.review({ after: after(a) });
    if (command === 'products') return catalog.products({ after: after(a) });
    if (command === 'recheck' || command === 'recheck-apply') {
      return catalog.recheck({ after: after(a) }, command === 'recheck-apply');
    }
    if (command === 'backfill') return { processed: catalog.backfill(a === undefined ? 50 : id(a)) };
  }
  if (args.length <= 2) {
    if (command === 'members') return catalog.members(id(a), { after: after(b) });
    if (command === 'decisions') return catalog.decisions(id(a), { after: after(b) });
    if (command === 'fields') return catalog.specs.fields(id(a), after(b));
    if (command === 'reference' && (a === 'cpu' || a === 'gpu') && b) return catalog.specs.reference(a, b);
  }
  if (args.length === 3 && command === 'correct') {
    return { decisionId: catalog.correct(id(a), id(b), c === 'none' ? null : id(c)) };
  }
  throw new Error('Invalid command or arguments. See docs/CATALOG.md for usage.');
}

const file = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite');
if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
  throw new Error('No inventory file. Check PC_SCOUT_DB or start the server first.');
}
const [command, request, pin, ...extra] = process.argv.slice(2);
if (command === 'preview-batch' || command === 'apply-batch') {
  if (!request || extra.length || (command === 'preview-batch' ? pin !== undefined : !pin) ||
      !statSync(request).isFile() || statSync(request).size > 16384) throw new Error('Invalid correction request');
  let input: Correction;
  try { input = JSON.parse(readFileSync(request, 'utf8')); }
  catch { throw new Error('Invalid correction input'); }
  const db = openDatabase(file);
  try {
    console.log(JSON.stringify(command === 'preview-batch' ? previewCorrection(db, input) :
      applyCorrection(db, input, pin!), null, 2));
  } finally { db.close(); }
} else {
  const db = new Ledger(file, new Set());
  try {
    console.log(JSON.stringify(execute(db.catalog, process.argv.slice(2)), null, 2));
  } finally {
    db.close();
  }
}
