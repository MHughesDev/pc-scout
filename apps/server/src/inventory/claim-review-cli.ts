import { lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { bounded } from '../components/claims/store.js';
import { Specifications } from './specifications.js';

try {
  const [dir,request] = process.argv.slice(2);
  const file = process.env.PC_SCOUT_DB;
  if (!dir || !request || !file || file === ':memory:') throw Error();
  const input = JSON.parse(bounded(request, 128000));
  // Open only an existing ledger. BEGIN IMMEDIATE serializes the pinned
  // decision against catalog edits without changing the ledger itself.
  if (!lstatSync(file).isFile()) throw Error();
  const db = new DatabaseSync(file, { allowExtension:false });
  try {
    const result = new Specifications(db).reviewClaims(dir, input);
    console.log(JSON.stringify(result,null,2));
  } finally { db.close(); }
} catch (e) {
  console.error(e instanceof Error && /^[a-z]+(?:-[a-z]+)+$/.test(e.message) ? e.message : 'invalid-review-or-storage');
  process.exitCode = 1;
}
