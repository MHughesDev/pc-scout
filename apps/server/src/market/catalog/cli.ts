import { CatalogDownloadError, downloadCatalog } from './download.js';
import { installCatalog, reserveDownload } from './store.js';

let error = 'Unable to reserve daily catalog refresh';
try {
  if (process.argv.length !== 2) {
    console.log(JSON.stringify({ error: 'Usage: pnpm catalog:refresh' }));
    process.exitCode = 2;
  } else if (!reserveDownload()) {
    console.log(JSON.stringify({ status: 'skipped', reason: 'Already attempted this UTC day' }));
  } else {
    error = 'Catalog download failed';
    const { bytes, sha256, count } = await downloadCatalog();
    error = 'Catalog validation or installation failed';
    const { date, added, excluded } = installCatalog(bytes, sha256, count);
    console.log(JSON.stringify({ status: 'checked', date, count, added, excluded, sha256 }));
  }
} catch (cause) {
  console.log(JSON.stringify({ error: cause instanceof CatalogDownloadError ? cause.message : error }));
  process.exitCode = 1;
}
