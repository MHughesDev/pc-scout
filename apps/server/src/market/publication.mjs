import { weekOf } from './release.mjs';
import { createHash } from 'node:crypto';

const source = 'pricify-ai/pc-hardware-prices';
const feeds = ['cpu', 'hdd', 'psu', 'rams', 'rtx', 'ssd', 'vga', 'ecc', 'motherboards', 'pccase'];
export const sites = week => week < '2026-W46' ? feeds.slice(0,7) : feeds;
const day = 86_400_000;

async function json(url, request, signal, max, digest) {
  const response = await request(url, {
    signal, redirect: 'error', credentials: 'omit',
    headers: { Accept: 'application/json', 'User-Agent': 'PC-Scout-open-history' },
  });
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url) || !response.body) {
    await response.body?.cancel();
    throw new Error('Price publication unavailable (' + response.status + ')');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > max) throw new Error('Publication exceeds budget');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (digest && createHash('sha256').update(body).digest('hex') !== digest) {
    throw new Error('Price publication checksum mismatch');
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
}

// Never follow URLs in the manifest. Every download uses the same immutable
// revision and fixed filenames, including when main changes during catch-up.
export async function publication(revision, request, signal) {
  const ref = revision ?? (await json('https://api.github.com/repos/' + source + '/git/ref/heads/main',
    request, signal, 100_000)).object?.sha;
  if (typeof ref !== 'string' || !/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid price source revision');
  const root = 'https://raw.githubusercontent.com/' + source + '/' + ref + '/';
  const path = week => 'data/' + week.replace('-', '/') + '/';
  const manifest = async week => {
    const m = await json(root + (week ? path(week) : 'latest/') + 'manifest.json', request, signal, 100_000);
    const monday = Date.parse(m.from);
    const generated = Date.parse(m.generated);
    if (m.dataset !== 'Pricify weekly PC hardware prices' || m.license !== 'CC BY 4.0' ||
      m.attribution !== 'Pricify (pricify.ai)' || !Number.isFinite(monday) ||
      new Date(monday).toISOString().slice(0,10) !== m.from || new Date(monday).getUTCDay() !== 1 ||
      new Date(monday + 6 * day).toISOString().slice(0,10) !== m.to || m.week !== weekOf(monday) ||
      m.week < '2026-W41' || (week && m.week !== week) || !Number.isFinite(generated) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(m.generated) ||
      generated < monday + 7 * day || generated > Date.now() ||
      Object.keys(m.sites ?? {}).length !== sites(m.week).length) throw new Error('Invalid price manifest');
    for (const name of sites(m.week)) {
      const key = name + '.live';
      const file = 'json/' + key + '.json';
      const count = m.sites[key]?.products;
      if (m.files?.json?.[key] !== file || !Number.isInteger(count) || count < 1 || count > 100 ||
          !/^[0-9a-f]{64}$/.test(m.sha256?.[file])) throw new Error('Incomplete price manifest');
    }
    return m;
  };
  const download = async m => {
    const documents = [];
    for (const name of sites(m.week)) {
      const key = name + '.live';
      const file = 'json/' + key + '.json';
      const doc = await json(root + path(m.week) + file, request, signal, 1_000_000, m.sha256[file]);
      if (doc.site !== key || doc.week !== m.week || doc.generated !== m.generated ||
          doc.products?.length !== m.sites[key].products) throw new Error('Price source mismatch');
      documents.push(doc);
    }
    return documents;
  };
  return { revision: ref, manifest, download };
}
