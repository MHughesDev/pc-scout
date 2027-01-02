import { DatabaseSync } from 'node:sqlite';
import { preview } from './preview.js';

const file = process.env.PC_SCOUT_DB;
if (!file || file === ':memory:') throw new Error('Specify an existing PC_SCOUT_DB');
const db = new DatabaseSync(file, { readOnly: true });
try {
  db.exec('BEGIN');
  console.log(JSON.stringify(preview(db, Number(process.argv[2] ?? 0)), null, 2));
} finally {
  db.close();
}
