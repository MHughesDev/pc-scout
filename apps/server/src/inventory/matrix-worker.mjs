import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';
const { scanCell } = await tsImport('./matrix.ts',import.meta.url);
const { file, policy, query } = workerData;
const db = new DatabaseSync(file,{readOnly:true});
try { parentPort.postMessage(scanCell(db,policy,query)); }
finally { db.close(); }
