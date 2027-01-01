import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { loadUsb, prepareUsb, usbPart, usbPath } from './usb-snapshot.js';

const [source, flag] = process.argv.slice(2);
if (!source || process.argv.length > 4 || flag !== undefined && flag !== '--write') {
  throw new Error('Usage: pack-usb.ts /path/to/usb.ids [--write]');
}
const stat = lstatSync(source);
if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('Invalid USB source');
const parts = prepareUsb(readFileSync(source));
const index = loadUsb(parts);
for (const [n, bytes] of parts.entries()) {
  if (flag === '--write') writeFileSync(usbPath(n), bytes);
  else if (!bytes.equals(usbPart(n))) throw new Error('Different USB partition ' + n);
}
console.log(JSON.stringify({ version: index.version, records: index.records.size, conflicts: index.conflicts }));
