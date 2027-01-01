import { CatalogDownloadError } from '../catalog/download.js';
import { refreshHistories } from './refresh.js';

if (process.argv.length !== 2) {
  console.log(JSON.stringify({ error: 'Usage: node --import tsx src/market/histories/cli.ts' }));
  process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(await refreshHistories())); }
  catch (error) {
    console.log(JSON.stringify({ error: error instanceof CatalogDownloadError ? error.message :
      'Check publisher policy, release integrity, revisions and the private market directory.' }));
    process.exitCode = 1;
  }
}
