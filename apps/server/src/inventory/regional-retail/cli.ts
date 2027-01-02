import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { regionalChange } from './change.js';

// Read one bounded private file at a time. No URL or remote source handling.
function input(path: string) {
  if (/^(?:[a-z][\w+.-]*:\/\/|[\\/]{2})/i.test(path)) throw new Error();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || !st.size || st.size > 8 * 1024 * 1024) throw new Error();
    const bytes = Buffer.alloc(st.size + 1);
    let n = 0;
    while (n < bytes.length) {
      const count = readSync(fd, bytes, n, bytes.length - n, null);
      if (!count) break;
      n += count;
    }
    if (n !== st.size || fstatSync(fd).ctimeMs !== st.ctimeMs) throw new Error();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0,n)));
  } finally { closeSync(fd); }
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 2) throw new Error();
  console.log(JSON.stringify(regionalChange(input(args[0]!), input(args[1]!))));
} catch {
  console.error('Expected two valid authorized regional files in chronological order.');
  process.exitCode = 1;
}
