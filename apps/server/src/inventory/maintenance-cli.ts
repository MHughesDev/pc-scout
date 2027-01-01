import { INVENTORY_SCHEMA_VERSION } from './database.js';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupInventory, restoreInventory } from './backup.js';
import { compactHistory, forgetOffer } from './maintenance.js';

function integer(arg?: string) {
  if (!arg || !/^[1-9]\d*$/.test(arg) || !Number.isSafeInteger(Number(arg))) throw new Error('Expected a positive integer');
  return Number(arg);
}

function execute([command, ...args]: string[]) {
  const file = process.env.PC_SCOUT_DB || join(homedir(), '.pc-scout', 'inventory.sqlite');
  if (command === 'restore' && args.length === 2) return restoreInventory(args[0]!, args[1]!);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('Select an existing local inventory file');
  if (command === 'backup' && args.length === 1) return backupInventory(file, args[0]!);

  const apply = args.length === 4 && args[2] === '--apply' && !!args[3];
  if ((command !== 'forget' && command !== 'compact') || (!apply && args.length !== 2)) {
    throw new Error('Invalid maintenance command. See docs/MAINTENANCE.md');
  }
  const first = integer(args[0]);
  const second = integer(args[1]);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000; PRAGMA secure_delete = ON;');
    if (db.prepare('PRAGMA user_version').get()?.user_version !== INVENTORY_SCHEMA_VERSION) {
      throw new Error('Expected the inventory schema for this release. Check the file and server version.');
    }
    const now = Date.now();
    const operation = (check?: () => void) => command === 'compact'
      ? compactHistory(db, first, second, check, now)
      : forgetOffer(db, first, second, check);
    const preview = operation();
    if (!apply) return { preview };
    // Offline only. Detect any other writer during backup before proceeding.
    const version = () => db.prepare('PRAGMA data_version').get()!.data_version;
    const before = version();
    const backup = backupInventory(file, args[3]!);
    const result = operation(() => {
      // This check runs after BEGIN IMMEDIATE. No writer can slip between
      // it and the operation that relies on this snapshot.
      if (version() !== before) throw new Error('Inventory changed during backup. Stop the server and retry.');
    });
    return { backup, result };
  } finally { db.close(); }
}

console.log(JSON.stringify(execute(process.argv.slice(2)), null, 2));
