import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { parsePciIds } from '@pc-scout/core';

const revision = 'fa594a208e301dbded7044c01996ee592d181cc0';
export const pciRelease = {
  source: 'https://github.com/pciutils/pciids/blob/' + revision + '/pci.ids',
  project: 'https://pci-ids.ucw.cz/',
  retrievedAt: '2027-01-01T19:19:42.473Z',
  committed: '2027-01-01T03:15:05+01:00',
  license: 'BSD-3-Clause',
  credit: 'PCI ID Project · Copyright Martin Mares and Albert Pool',
  version: '2027.01.01',
  rawSha256: '7a15bd43966c05916476978b597beaf662f2926f526cd5a4e92637ca2000562d',
  sampleSha256: '78b5aea253ec28907bd66500054b48e8f43936af0a4934e5bf078f3b4991bd10',
  parts: 10,
} as const;

const maxBytes = 175_000;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const pciPath = (index: number) => new URL('./data/pci/' + index + '.ids', import.meta.url);

export function bounded(path: URL | string, limit: number) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > limit) throw new Error('Invalid PCI file');
  return readFileSync(path);
}

// The source includes comments, class definitions and extensions which do
// not name devices. Preserve line positions for exact upstream citations.
export function preparePci(bytes: Buffer) {
  if (sha256(bytes) !== pciRelease.rawSha256) throw new Error('Unreviewed PCI release');
  const original = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parts: Buffer[] = [];
  let size = 0, lines: string[] = [];
  for (const [i, text] of original.split('\n').entries()) {
    if (text.startsWith('C 00 ')) break;
    const line = (i >= 20 && text.startsWith('#') ? '' : text.trimEnd()) + '\n';
    const length = Buffer.byteLength(line);
    if (size + length > maxBytes) {
      parts.push(Buffer.from(lines.join('')));
      lines = [];
      size = 0;
    }
    lines.push(line);
    size += length;
  }
  if (size) parts.push(Buffer.from(lines.join('').trimEnd() + '\n'));
  return parts;
}

export function loadPci(parts: Buffer[] = Array.from({ length: pciRelease.parts }, (_, n) => bounded(pciPath(n), maxBytes))) {
  if (parts.length !== pciRelease.parts || parts.some(part => !part.length || part.length > maxBytes)) {
    throw new Error('Invalid PCI partitions');
  }
  const data = Buffer.concat(parts);
  if (sha256(data) !== pciRelease.sampleSha256) throw new Error('PCI checksum mismatch');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const { source, license, retrievedAt, version } = pciRelease;
  const index = parsePciIds(text, { source, license, retrievedAt });
  if (index.provenance.version !== version || index.records.size !== 43056) throw new Error('Incomplete PCI release');
  return index;
}
