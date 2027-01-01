import { installEdition } from './install-auction-archive.mjs';
import { repository, csvFile, buildArchive } from './auction-archive.mjs';

const [mode, revision, ...extra] = process.argv.slice(2);
if (!['--check', '--preview', '--write'].includes(mode) || !revision || !/^[a-f0-9]{40}$/.test(revision) || extra.length) {
  throw new Error('Usage: node scripts/refresh-auction-archive.mjs --check|--preview|--write <reviewed GovAuctions commit SHA>');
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
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

const license = await download('LICENSE', 32_000);
const manifest = JSON.parse(await download('manifest.json', 64_000));
const csv = await download(csvFile, 24_000_000);
const archive = buildArchive(csv, manifest, license, revision);
const destination = new URL('../apps/web/src/data/gsa-archive.json', import.meta.url);
const delta = await installEdition(destination, archive, mode);
const { lots, openings, ...summary } = archive;
console.log(JSON.stringify({ mode, delta, ...summary, included: lots.length, openingOnly: openings.length }, null, 2));
