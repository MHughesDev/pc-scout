import { writeFileSync } from 'node:fs';
import { bounded, loadPci, pciPath, preparePci } from './pci-snapshot.js';

const [source, flag] = process.argv.slice(2);
if (!source || process.argv.length > 4 || flag !== undefined && flag !== '--write') {
  throw new Error('Usage: pack-pci.ts /path/to/pci.ids [--write]');
}
const parts = preparePci(bounded(source, 2 * 1024 * 1024));
const index = loadPci(parts);
for (const [n, bytes] of parts.entries()) {
  if (flag === '--write') writeFileSync(pciPath(n), bytes);
  else if (!bytes.equals(bounded(pciPath(n), 175_000))) throw new Error('Different PCI partition ' + n);
}
console.log(JSON.stringify({ ...index.provenance, records: index.records.size, conflicts: index.conflicts }));
