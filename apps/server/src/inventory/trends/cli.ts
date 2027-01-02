import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { openDatabase } from '../database.js';
import { rebuildBatch } from './rebuild.js';

function main() {
  const [file,mode,...rest]=process.argv.slice(2);
  if (!file || !isAbsolute(file) || !lstatSync(file).isFile() || rest.length ||
      (mode!=='--resume' && mode!=='--restart')) throw Error('Invalid arguments');
  const db=openDatabase(file);
  try {
    let progress;
    const start=performance.now();
    do {
      progress=rebuildBatch(db,5000,!progress && mode==='--restart');
      console.log(JSON.stringify({...progress,elapsedMs:performance.now()-start}));
    } while(!progress.complete);
  } finally {db.close();}
}
try { main(); }
catch { console.error('Trend rebuild stopped. Supply an existing absolute inventory path and --resume or --restart.');process.exitCode=1; }
