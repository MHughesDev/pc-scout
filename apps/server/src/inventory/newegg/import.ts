import { readRetailFile, saveRetailImport } from '../retail-file.js';
import { retailArguments, RetailImportError } from '../retail-import.js';
import { prepareNewegg } from './prepare.js';

export function importNewegg(args: string[], database?: string) {
  const { file, scope, apply } = retailArguments(args);
  const batch = prepareNewegg(scope, readRetailFile(file));
  const result = saveRetailImport(batch, apply, database, (row, previous) => {
    if (row.identifiers?.sku !== previous.identifiers?.sku || row.identifiers?.mpn !== previous.identifiers?.mpn)
      throw new RetailImportError('changed_variant');
  });
  return { ...result, sellerItems: batch.rows.length };
}
