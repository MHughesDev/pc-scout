import { CatalogDownloadError } from '../catalog/download.js';
import { reserveDownload } from '../catalog/store.js';
import { downloadStorage } from './release.js';
import { installStorage, storageFolder } from './store.js';

let error = 'Unable to reserve storage refresh';
try {
  if (process.argv.length !== 2) {
    console.log(JSON.stringify({ error: 'Storage refresh takes no arguments' }));
    process.exitCode = 2;
  } else if (!reserveDownload(storageFolder())) {
    console.log(JSON.stringify({ status: 'skipped', reason: 'Already attempted this UTC day' }));
  } else {
    error = 'Storage download, policy or license check failed';
    const release = await downloadStorage();
    error = 'Invalid or conflicting history. Previous archive preserved.';
    const added = installStorage(release);
    console.log(JSON.stringify({ status: 'checked', added, ...release.meta }));
  }
} catch (cause) {
  console.log(JSON.stringify({ error: cause instanceof CatalogDownloadError ? cause.message : error }));
  process.exitCode = 1;
}
