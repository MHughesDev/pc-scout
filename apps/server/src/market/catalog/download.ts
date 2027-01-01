import { createHash } from 'node:crypto';
import { retailAllowed } from '@pc-scout/providers';

const host = 'https://techfuelhq.com';
const page = host + '/data/pc-parts-deal-finder/';
const csv = host + '/data/live-1p-pc-parts-deals-2026.csv';
const license = 'https://creativecommons.org/licenses/by/4.0/';

export class CatalogDownloadError extends Error {}

export async function read(request: typeof fetch, signal: AbortSignal, url: string,
  stage: string, accept: string, limit: number) {
  try {
    const response = await request(url, {
      signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: accept, 'User-Agent': 'PCScout/1.0' },
    });
    if (response.status !== 200 || response.redirected || (response.url && response.url !== url)) {
      void response.body?.cancel().catch(() => {});
      throw new CatalogDownloadError(stage + ' refused (HTTP ' + response.status + ')');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new CatalogDownloadError(stage + ' missing body');
    // Bound the decoded bytes even for chunked and compressed responses.
    const data = new Uint8Array(limit);
    let length = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) return data.subarray(0, length);
        if (length + value.byteLength > limit) throw new CatalogDownloadError(stage + ' exceeds size limit');
        data.set(value, length);
        length += value.byteLength;
      }
    } finally { void reader.cancel().catch(() => {}); }
  } catch (error) {
    if (error instanceof CatalogDownloadError) throw error;
    throw new CatalogDownloadError(stage + (signal.aborted ? ' timeout' : ' request failed'));
  }
}

function publication(html: string) {
  // The page also has an Article with an unrelated image license. Bind the
  // license to the exact dataset and CSV, never to a free-text footer.
  let found = false;
  for (const match of html.matchAll(/<script\s+type=["']?application\/ld\+json["']?\s*>([^<]{1,32768})<\/script>/gi)) {
    const meta = JSON.parse(match[1]!);
    if (meta?.['@type'] !== 'Dataset' || meta.identifier !== 'techfuelhq-live-1p-pc-parts-deals') continue;
    if (found || meta.url !== page || meta.license !== license || meta.isAccessibleForFree !== true ||
        !Array.isArray(meta.distribution) || meta.distribution.length !== 1 ||
        meta.distribution[0]?.contentUrl !== csv || meta.distribution[0].encodingFormat !== 'text/csv') {
      throw new CatalogDownloadError('Publisher license or CSV distribution changed');
    }
    found = true;
  }
  if (!found) throw new CatalogDownloadError('Publisher dataset license missing');

  const rows = [...html.matchAll(/<code>\/data\/live-1p-pc-parts-deals-2026\.csv<\/code>/g)];
  if (rows.length === 1) {
    const text = html.slice(rows[0]!.index! + rows[0]![0].length, rows[0]!.index! + 512);
    const hashes = /^\s*\([\d.]+ [KM]?B · ([1-9]\d{0,4}) rows\)<\/span>\s*<code class=["']?v3-dataset-cite__sha["']?>([a-f0-9]{64})<\/code>/.exec(text);
    if (hashes && Number(hashes[1]) <= 2000) return { count: Number(hashes[1]), sha256: hashes[2]! };
  }
  throw new CatalogDownloadError('Publisher row count or checksum missing or ambiguous');
}

/** One fresh policy and one fixed release. No discovery, retries or merchant requests. */
export async function downloadCatalog(request = fetch) {
  const signal = AbortSignal.timeout(30_000);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const rules = await read(request, signal, host + '/robots.txt', 'Robots', 'text/plain', 512 * 1024);
  let allowed = false;
  try {
    const policy = decoder.decode(rules);
    allowed = retailAllowed(policy, new URL(page)) && retailAllowed(policy, new URL(csv));
  } catch { /* Fail closed on invalid UTF-8 or malformed path escapes. */ }
  if (!allowed) throw new CatalogDownloadError('Robots policy invalid or disallows catalog access');

  const html = await read(request, signal, page, 'Publisher', 'text/html', 2 * 1024 * 1024);
  let metadata;
  try { metadata = publication(decoder.decode(html)); }
  catch (error) {
    if (error instanceof CatalogDownloadError) throw error;
    throw new CatalogDownloadError('Publisher metadata invalid');
  }
  const bytes = await read(request, signal, csv, 'CSV', 'text/csv', 1024 * 1024);
  if (createHash('sha256').update(bytes).digest('hex') !== metadata.sha256) {
    throw new CatalogDownloadError('CSV checksum mismatch');
  }
  return { bytes, ...metadata };
}
