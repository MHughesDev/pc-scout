import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check } from './snapshot.js';
import { preview } from './edition.js';

// Publish only a finished, independently re-read pair into a fresh directory.
// Never change a running server's files. The version and both datasets move
// through Git together, preserving the previous edition for rollback.
export function stage(target: string, build: (scratch: string) => void) {
  check(!existsSync(target), 'output exists');
  const scratch = mkdtempSync(target + '.tmp-');
  try {
    build(scratch);
    check(!existsSync(target), 'output exists');
    renameSync(scratch, target);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function prepare(root: string, target: string, reviewedDigest: string) {
  const report = preview(root);
  check(report.reviewDigest === reviewedDigest, 'stale review');
  check(report.editions.every(e => e.compatible), 'schema review');
  stage(target, dir => {
    for (const { source, chunks } of report.editions) {
      mkdirSync(join(dir, source));
      for (const name of ['manifest.json', ...Array.from({ length: chunks }, (_, i) => i + '.jsonl')]) {
        const path = join(root, source, name);
        const info = lstatSync(path);
        check(info.isFile() && info.size <= 300_000, 'staged file');
        copyFileSync(path, join(dir, source, name));
      }
    }
    check(preview(dir).reviewDigest === reviewedDigest, 'staged pair changed');
    const pins = { schema: 1, ...Object.fromEntries(report.editions.map(e => [e.source, e.next])) };
    writeFileSync(join(dir, 'reviewed.json'), JSON.stringify(pins, null, 2) + '\n', { flag: 'wx' });
  });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , root, digest, target] = process.argv;
  check(root && [3, 5].includes(process.argv.length), 'usage: review.ts CANDIDATE [REVIEW_DIGEST NEW_DIRECTORY]');
  console.log(JSON.stringify(target ? prepare(root, target, digest!) : preview(root), null, 2));
}
