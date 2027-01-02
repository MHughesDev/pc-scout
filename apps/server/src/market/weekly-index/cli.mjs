import { weeklyPage, weeklyPages } from './index.mjs';
import { once } from 'node:events';

try {
  const [size, cursor, ...extra] = process.argv.slice(2);
  if (extra.length || (size !== undefined && !/^(?:[1-9]|[1-4]\d|5[0-2])$/.test(size)))
    throw new Error('Expected page size and optional cursor');
  const pages = size ? [weeklyPage({ limit:Number(size), cursor })] : weeklyPages();
  for (const result of pages) {
    if (!process.stdout.write(JSON.stringify(result) + '\n')) await once(process.stdout, 'drain');
  }
} catch {
  console.error('Could not index weekly prices. Check the market folder and page size (1–52). Restart without a cursor if the archive changed.');
  process.exitCode = 1;
}
