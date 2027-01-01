import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, digest, displayParts, licenseDigest, sourceFiles, summarizeDisplays } from './display-build.js';

const [dir, flag] = process.argv.slice(2);
if (!dir || process.argv.length > 4 || flag !== undefined && flag !== '--write') {
  throw new Error('Usage: pack-displays.ts /path/to/staged/tables [--write]');
}
function text(name: string, hash: string) {
  const path = join(dir!, name);
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size < 8 * 1024 * 1024);
  const bytes = readFileSync(path);
  check(digest(bytes) === hash);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
text('LICENSE', licenseDigest);
const { rows, panels, losses } = summarizeDisplays({
  digital: text(sourceFiles.digital.file, sourceFiles.digital.sha256),
  analog: text(sourceFiles.analog.file, sourceFiles.analog.sha256),
});
check(rows.analog === sourceFiles.analog.rows && rows.digital === sourceFiles.digital.rows);
const parts = displayParts(panels);
const manifest = {
  project: 'https://github.com/linuxhw/EDID', credit: 'Linux Hardware project, EDID summaries',
  license: 'https://creativecommons.org/licenses/by/4.0/', losses,
  parts: parts.map(bytes => digest(bytes)),
};
const save = (name: string, bytes: Buffer) => {
  const path = new URL('./display-data/' + name, import.meta.url);
  if (flag === '--write') writeFileSync(path, bytes);
  else check(readFileSync(path).equals(bytes));
};
parts.forEach((bytes, i) => save(i + '.jsonl', bytes));
const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
save('manifest.json', bytes);
console.log(JSON.stringify({ manifest: digest(bytes), rows, losses, groups: panels.length, parts: parts.length }));
