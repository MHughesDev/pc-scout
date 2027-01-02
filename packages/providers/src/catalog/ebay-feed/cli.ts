import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { browseOverlap } from './compare.js';
import { stageFeed, type FeedFile } from './stage.js';

function read(file: string) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || !st.size || st.size > 8 * 1024 * 1024) throw new Error();
    const bytes = Buffer.alloc(st.size);
    let n = 0;
    while (n < bytes.length) {
      const count = readSync(fd, bytes, n, bytes.length - n, null);
      if (!count) throw new Error();
      n += count;
    }
    if (fstatSync(fd).ctimeMs !== st.ctimeMs) throw new Error();
    return bytes;
  } finally { closeSync(fd); }
}

function* files(folder: string, meta: Omit<FeedFile,'bytes'>[]) {
  if (!Array.isArray(meta) || meta.length > 169) throw new Error();
  for (const [i, data] of meta.entries()) yield { ...data, bytes:read(join(folder, i + '.tsv.gz')) };
}

try {
  const [folder,...extra] = process.argv.slice(2);
  if (!folder || extra.length || /^(?:[a-z][\w+.-]*:\/\/|[\\/]{2})/i.test(folder)) throw new Error();
  const raw = read(join(folder, 'manifest.json'));
  const { grant, editions, browse } = JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw));
  const stage = stageFeed(grant,files(folder,editions));
  console.log(JSON.stringify({ ...stage.summary, editions:stage.editions, browse:browseOverlap(stage,browse) }));
} catch {
  console.error('Feed staging failed. Check private scope, manifest and contiguous files.');
  process.exitCode = 1;
}
