import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { webIcons } from './scout-icon.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const root = join(app, 'dist-customer');
webIcons();
await build({ configFile: join(app, 'vite.customer.ts') });

const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(root.length).replaceAll('\\', '/')).sort();
const template = readFileSync(new URL('./customer-worker.js', import.meta.url), 'utf8');
const revision = createHash('sha256').update(template);
for (const file of files) {
  if (!/^\/(index\.html|manifest\.webmanifest|icon-(180|192|512)\.png|assets\/[a-zA-Z0-9_-]+\.(js|css))$/.test(file)) {
    throw new Error('Refusing to cache unexpected file ' + file);
  }
  revision.update(file).update(readFileSync(join(root, file)));
}
writeFileSync(join(root, 'sw.js'), template.replace('__FILES__', JSON.stringify(files))
  .replace('__VERSION__', revision.digest('hex').slice(0, 20)));
