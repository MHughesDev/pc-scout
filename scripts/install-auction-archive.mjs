import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { compareEditions, serialize } from './auction-archive.mjs';

/** Only the write path takes the exclusive staging file. Re-read the current
 * edition under that lock so two downloads finishing out of order cannot regress it. */
export async function installEdition(destination, archive, mode) {
  const output = serialize(archive);
  const stage = new URL('./gsa-archive.pending', destination);
  const write = mode === '--write';
  if (write) await writeFile(stage, '', { flag: 'wx' });
  let promoted = false;
  try {
    const existing = (await readFile(destination, 'utf8')).replaceAll('\r\n', '\n');
    const delta = compareEditions(JSON.parse(existing), archive);
    if (mode === '--check' && existing !== output) throw new Error('The bundled snapshot differs from this revision');
    if (write && !delta.replay) {
      if (!delta.canReplace) throw new Error('Review non-cumulative auction release: ' + JSON.stringify(delta));
      await writeFile(stage, output, { flush: true });
      await rename(stage, destination);
      promoted = true;
    }
    return delta;
  } finally {
    if (write && !promoted) await unlink(stage);
  }
}
