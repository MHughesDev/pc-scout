import { readFile } from 'node:fs/promises';
import { digest, historicalEdition } from './auction-revisions.mjs';
import { approveEdition, inspectEdition, installEdition, rollbackEdition, stageEdition } from './install-auction-archive.mjs';
import { repository, csvFile, buildArchive } from './auction-archive.mjs';

const destination = new URL('../apps/web/src/data/gsa-archive.json', import.meta.url);
const folder = new URL('../.pc-scout/gsa-review/', import.meta.url);
const [mode, revision, ...extra] = process.argv.slice(2);
const local = new Map([
  ['--inspect', () => inspectEdition(folder, revision)],
  ['--approve', () => approveEdition(destination, folder, revision)],
  ['--rollback', () => rollbackEdition(destination, folder, revision)],
]);
if (extra.length || !revision) throw new Error('Expected one action and one revision or review ticket');
if (local.has(mode)) {
  console.log(JSON.stringify(await local.get(mode)(), null, 2));
} else if (mode === '--history') {
  const baseline = JSON.parse(await readFile(destination, 'utf8'));
  const editions = JSON.parse(await readFile(new URL('./auction-editions.json', import.meta.url), 'utf8'));
  console.log(JSON.stringify(historicalEdition(baseline, editions, revision), null, 2));
} else {
  if (!['--check', '--preview', '--stage'].includes(mode) || !/^[a-f0-9]{40}$/.test(revision)) {
    throw new Error('Expected --check, --preview or --stage and a reviewed GovAuctions commit SHA. Review --stage before --approve.');
  }
  await refresh();
}

// Explicit CLI only. Pin all three public files to the same immutable revision.
// Use a dedicated HTTPS endpoint without credentials, redirects or arbitrary URL input.
async function download(file, maxBytes) {
  const url = 'https://raw.githubusercontent.com/' + repository + '/' + revision + '/' + file;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(45_000), redirect: 'error', credentials: 'omit',
    headers: { 'User-Agent': 'PC-Scout-GSA-archive/1.0' },
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Archive download failed for ' + file + ' (HTTP ' + response.status + ')');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('Archive byte limit exceeded');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: file === csvFile }).decode(Buffer.concat(chunks));
}

async function refresh() {
  const license = await download('LICENSE', 32_000);
  const manifest = JSON.parse(await download('manifest.json', 64_000));
  const csv = await download(csvFile, 24_000_000);
  const archive = buildArchive(csv, manifest, license, revision);
  const csvSha256 = digest(csv);
  if (mode === '--stage') {
    console.log(JSON.stringify(await stageEdition(destination, folder, archive, csvSha256), null, 2));
    return;
  }
  const delta = await installEdition(destination, archive, mode);
  const { lots, openings, ...summary } = archive;
  console.log(JSON.stringify({ mode, csvSha256, delta, ...summary, included: lots.length, openingOnly: openings.length }, null, 2));
}
