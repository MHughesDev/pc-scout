import { openSync, closeSync, fstatSync, readSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { freeze, packets, type Manifest, type Panel } from './holdout.js';
import { evaluateHoldout } from './holdout-report.js';

function read(path: string) {
  if (!isAbsolute(path)) throw Error();
  const fd = openSync(path,'r');
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.size > 4_000_000 || s.size === 0) throw Error();
    const bytes = Buffer.alloc(s.size);
    if (readSync(fd,bytes) !== bytes.length || fstatSync(fd).size !== bytes.length) throw Error();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally { closeSync(fd); }
}

try {
  const [cmd, path, other, ...rest] = process.argv.slice(2);
  if (!path || !other || rest.length || !isAbsolute(other)) throw Error();
  const manifest = read(path) as Manifest;
  if (cmd === 'blind') {
    const set = freeze(manifest);
    writeFileSync(other, JSON.stringify(packets(set)), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ frame: set.frame, eligible: set.eligible, sampled: set.sample.length }));
  } else if (cmd === 'score') {
    console.log(JSON.stringify(evaluateHoldout(manifest, read(other) as Panel), null, 2));
  } else throw Error();
} catch {
  console.error('Private identity evaluation withheld. Check scope, files, frozen pin and judgment eligibility.');
  process.exitCode = 1;
}
