import { CatalogDownloadError } from '../catalog/download.js';
import { refreshDaily } from '../daily-refresh.js';

try {
  if (process.argv.length !== 2) {
    console.log(JSON.stringify({ error: 'Usage: pnpm catalog:refresh' }));
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify(await refreshDaily('catalog')));
  }
} catch (cause) {
  console.log(JSON.stringify({ error: cause instanceof CatalogDownloadError ? cause.message :
    'Unable to reserve, validate or install the catalog release. Check the publisher and local archive.' }));
  process.exitCode = 1;
}
