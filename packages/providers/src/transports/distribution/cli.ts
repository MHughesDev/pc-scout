import { previewDistribution, quantityQuote } from './index.js';

try {
  const [quantity, minutes, ...extra] = process.argv.slice(2);
  if (extra.length || !quantity || !minutes || !/^[1-9]\d{0,9}$/.test(quantity) ||
      !/^[1-9]\d?$/.test(minutes) || Number(minutes) > 60) throw Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if ((size += chunk.length) > 2 * 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const now = Date.now();
  const result = previewDistribution(JSON.parse(json), now);
  const quoted = result.rows.map(row => quantityQuote(row, Number(quantity), now, Number(minutes) * 60_000)).filter(Boolean);
  console.log(JSON.stringify({ ...result.counts, requested: Number(quantity), quoted: quoted.length,
    enough: quoted.filter(q => q?.enough).length, stockUnknown: quoted.filter(q => q?.enough == null).length }));
} catch {
  console.error('Expected a scoped distributor slice, positive quantity and stock age limit of 1–60 minutes.');
  process.exitCode = 1;
}
