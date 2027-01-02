import { compareBranches } from './index.js';

try {
  const [radius, ...extra] = process.argv.slice(2);
  if (extra.length || (radius !== undefined && !/^\d+(?:\.\d+)?$/.test(radius))) throw Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if ((size += chunk.length) > 2 * 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  const json = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const result = compareBranches(JSON.parse(json), radius === undefined ? undefined : Number(radius));
  console.log(JSON.stringify(result.counts));
} catch {
  console.error('Expected a scoped, current US branch document and optional radius in km.');
  process.exitCode = 1;
}
