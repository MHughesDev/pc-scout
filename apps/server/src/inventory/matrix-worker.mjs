import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { tsImport } from 'tsx/esm/api';
const { scanCell } = await tsImport('./matrix.ts',import.meta.url);
const { scanPopulations } = await tsImport('./populations.ts',import.meta.url);
const { scanFields } = await tsImport('./field-gaps.ts',import.meta.url);
const { file, policy, query } = workerData;
const db = new DatabaseSync(file,{readOnly:true});
try { parentPort.postMessage('dimension' in query ? scanPopulations(db,policy,query) :
  'after' in query ? scanCell(db,policy,query) : scanFields(db,query)); }
finally { db.close(); }
