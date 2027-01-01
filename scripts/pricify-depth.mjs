// Offline regeneration from a pinned local clone. Compare every original row
// before adding context. All source and manifest checks match the live updater.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { packWeek } from '../apps/server/src/market/release.mjs';
import { publication } from '../apps/server/src/market/publication.mjs';

const [folder, option] = process.argv.slice(2);
if (!folder || (option && option !== '--write')) throw Error('Expected path to Pricify checkout and optional --write');
const root = new URL('../apps/server/src/market/data/', import.meta.url);
const revision = '9da85f23a3f9847f5141842992456ae1d9aedae0';
const source = await publication(revision, async url => {
  const path = new URL(url).pathname.split('/').slice(4).join('/');
  assert.match(path, /^data\/2026\/W(?:4[1-9]|5[0-2])\/(?:manifest|json\/[a-z]+\.live)\.json$/);
  return new Response(readFileSync(join(folder, path)));
});
const checked = [];
for (let i = 41; i <= 52; i++) {
  const week = '2026-W' + i;
  const manifest = await source.manifest(week);
  const { depth, ...prices } = packWeek(await source.download(manifest), revision);
  const original = JSON.parse(readFileSync(new URL(week + '.json', root), 'utf8'));
  assert.deepEqual(prices, original);
  // Select only the named public fields. The model column is a short series
  // label. Reject URLs, control text and unexpected characters before writing.
  const rows = original.rows.map(([id]) => {
    const { shops, model, launchCents, listCents, low30, high30, stocked30, daysAtClose } = depth[id];
    if (model !== null) {
      assert.match(model, /^[a-zA-Z0-9 (),&+#:.'™\/_-]{1,64}$/);
      assert.doesNotMatch(model, /https?:|www\.|\/\//i);
    }
    return [id, shops, model, launchCents, listCents, low30, high30, stocked30, daysAtClose];
  });
  const header = {
    credit: 'Pricify (pricify.ai)', publisher: 'https://pricify.ai', license: 'https://creativecommons.org/licenses/by/4.0/',
    source: 'https://github.com/pricify-ai/pc-hardware-prices/tree/' + revision + '/data/2026/W' + i + '/json',
    fields: ['productId', 'dailyShopCounts', 'model', 'launchCents', 'listCents', 'low30Cents', 'high30Cents', 'stocked30', 'daysAtClose'],
    digest: createHash('sha256').update(JSON.stringify([original, rows])).digest('hex'),
  };
  checked.push({ week, header, rows });
}
for (const { week, header, rows } of checked) {
  const output = new URL('context/' + week + '.json', root);
  const text = JSON.stringify(header).slice(0, -1) + ',"rows":[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + ']}\n';
  assert.ok(Buffer.byteLength(text) <= 100000);
  if (option) writeFileSync(output, text);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), { ...header, rows });
  console.log(week, rows.length);
}
