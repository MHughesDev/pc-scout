import { RetailImportError } from '../retail-import.js';
import { importNewegg } from './import.js';

try {
  console.log(JSON.stringify(importNewegg(process.argv.slice(2))));
} catch (error) {
  console.error('Newegg import failed', error instanceof RetailImportError ? error.message : 'file_format_or_database');
  process.exitCode = 1;
}
