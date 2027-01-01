import { lstatSync, readFileSync } from 'node:fs';
import { check, digest, type Panel } from './display-build.js';

type Manifest = {
  project: string; credit: string; license: string;
  losses: { invalidCode: number; invalidInches: number; invalidYear: number; invalidResolution: number };
  parts: string[];
};

export function checkedDisplayFile(bytes: Buffer, hash: string) {
  check(bytes.length > 0 && bytes.length <= 175000 && digest(bytes) === hash);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function read(file: string, hash: string) {
  const path = new URL('./display-data/' + file, import.meta.url);
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= 175000);
  return checkedDisplayFile(readFileSync(path), hash);
}

export function loadDisplays() {
  const release: Manifest = JSON.parse(read('manifest.json', '66c441b8bedcbd244e4a0bdb60a11ccdfe951710dfdd22f376cf839151d0ca96'));
  const rows: Panel[] = release.parts.flatMap((hash, i) =>
    read(i + '.jsonl', hash).trimEnd().split('\n').map(line => JSON.parse(line)));
  check(rows.length === 29015);
  return { rows, release };
}
