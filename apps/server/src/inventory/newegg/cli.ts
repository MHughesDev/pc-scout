import { compareBundledNewegg } from './overlap.js';
import { RetailImportError } from '../retail-import.js';
import { importNewegg } from './import.js';

try {
  const args = process.argv.slice(2);
  console.log(JSON.stringify(args.length === 1 && args[0] === '--bundles' ? compareBundledNewegg() : importNewegg(args)));
} catch (error) {
  console.error('Newegg import failed', error instanceof RetailImportError ? error.message : 'file_format_or_database');
  process.exitCode = 1;
}
