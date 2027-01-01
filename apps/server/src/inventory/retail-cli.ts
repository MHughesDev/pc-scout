import { importRetailFile } from './retail-file.js';
import { RetailImportError } from './retail-import.js';

try {
  console.log(JSON.stringify(importRetailFile(process.argv.slice(2))));
} catch (error) {
  const reason = error instanceof RetailImportError ? error.message : 'file_format_or_database';
  console.error('Retail import failed (' + reason + '). See docs/RETAIL_FILES.md.');
  process.exitCode = 1;
}
