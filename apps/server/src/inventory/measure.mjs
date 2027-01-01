// Keep the current-offer scan off the request/collection event loop. Workers
// never initialize a ledger, migrate the database or access any providers.
import { DatabaseSync } from 'node:sqlite';
import { workerData, parentPort } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';
const { dataHealth } = await tsImport('./data-health.ts', import.meta.url);
const { file, policy, now } = workerData;
const db = new DatabaseSync(file, { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout=1000');
  parentPort.postMessage(dataHealth(db, policy, now));
} finally { db.close(); }
