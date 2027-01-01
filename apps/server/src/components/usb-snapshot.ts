import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { parseUsbIds } from '@pc-scout/core';

export const usbRelease = {
  source: 'https://usb-ids.gowdy.us/usb.ids',
  project: 'https://usb-ids.gowdy.us/',
  retrievedAt: '2027-01-01T19:26:59.725Z',
  license: 'BSD-3-Clause',
  credit: 'USB ID Repository · Stephen J. Gowdy and contributors',
  version: '2026.12.25',
  rawSha256: '8040b50a3e12c10d292d6b82f3b899d68a397a4c01310a256ac68428b551c722',
  sampleSha256: '591c8c23a0de37e004324f501266f83d96d91165fcb2e0010300af139b4dee4c',
  parts: 4,
} as const;
const maxBytes = 175000;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
export const usbPath = (index: number) => new URL('./data/usb/' + index + '.ids', import.meta.url);

export function usbPart(index: number) {
  const path = usbPath(index);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('Invalid USB partition');
  return readFileSync(path);
}

/** Split bytes before decoding. A legacy keyboard usage label after C 00
 * contains a non-UTF-8 byte, outside the vendor and device table. */
export function prepareUsb(bytes: Buffer) {
  if (sha256(bytes) !== usbRelease.rawSha256) throw new Error('Unreviewed USB edition');
  const end = bytes.indexOf('\nC 00 ');
  if (end < 0) throw new Error('Missing USB class boundary');
  const data = decode(bytes.subarray(0, end));
  const lines = data.split('\n').map(s => s.startsWith('#') && !/^# (Version|Date):/.test(s) ? '' : s.trimEnd());
  const cleaned = Buffer.from(lines.join('\n').trimEnd() + '\n');
  const parts: Buffer[] = [];
  for (let start = 0; start < cleaned.length;) {
    const last = cleaned.lastIndexOf(10, start + maxBytes - 1);
    if (last < start) throw new Error('Oversized USB record');
    parts.push(cleaned.subarray(start, last + 1));
    start = last + 1;
  }
  return parts;
}

export function loadUsb(parts: Buffer[] = Array.from({ length: usbRelease.parts }, (_, n) => usbPart(n))) {
  if (parts.length !== usbRelease.parts || parts.some(part => !part.length || part.length > maxBytes)) {
    throw new Error('Invalid USB partitions');
  }
  const bytes = Buffer.concat(parts);
  if (sha256(bytes) !== usbRelease.sampleSha256) throw new Error('USB checksum mismatch');
  const index = parseUsbIds(decode(bytes));
  if (index.version !== usbRelease.version || index.records.size !== 24017) throw new Error('Incomplete USB publication');
  return index;
}
