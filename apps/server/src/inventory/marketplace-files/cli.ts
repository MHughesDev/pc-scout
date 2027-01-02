import { marketplaceChanges } from './history.js';
import { publishedItems } from './profiles.js';

async function compareInput() {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > 8 * 1024 * 1024) throw new Error();
    chunks.push(chunk);
  }
  const files = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(Buffer.concat(chunks)));
  if (!Array.isArray(files) || files.length !== 2) throw new Error();
  return marketplaceChanges(files[0], files[1]);
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--bundle','--stdin'].includes(args[0]!)) throw new Error();
  console.log(JSON.stringify(args[0] === '--bundle' ? publishedItems() : await compareInput()));
} catch {
  console.error('Provide --bundle or --stdin with two eligible private editions.');
  process.exitCode = 1;
}
