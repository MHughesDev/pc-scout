import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prices } from '../src/market/independent-series/index.mjs';

test('Happy Endpoint product-days reconcile after re-open, preserving the missing day and label ambiguity', () => {
  const first = prices();
  assert.deepEqual(first.coverage, {input:5930,retained:1033,excluded:4897,quarantined:455,
    first:'2025-04-02',last:'2026-11-01',dates:578,gaps:1});
  const result = new Set();
  for (const category of ['chromebook','headset']) {
    let offset = 0;
    do {
      const page = prices({category, audit:true, offset});
      assert.ok(page.rows.length <= 25);
      assert.equal(page.comparable,false);
      for (const item of page.rows) result.add(page.id + '/' + item.day);
      offset = page.next;
    } while (offset !== null);
  }
  assert.equal(result.size,1033);
  assert.deepEqual(first,prices());
  assert.equal(prices({from:'2025-09-02',through:'2025-09-02'}).total,0);
  assert.equal(prices({category:'headset'}).total,0);
  assert.equal(prices({category:'headset',audit:true}).total,455);
  for (const params of [{limit:101},{offset:-1},{basis:'fixed'},{category:'cpu'},{through:'2025-02-29'}])
    assert.throws(() => prices(params));
});

test('withdrawal, price collisions, incomplete data and an alternate distribution stop reads', t => {
  const folder = mkdtempSync(join(tmpdir(),'series-'));
  const root = pathToFileURL(folder + '/');
  t.after(() => rmSync(folder,{recursive:true,force:true}));
  const source = new URL('source.json',root), daily = new URL('daily.json',root);
  const restore = () => {
    for (const file of ['source.json','daily.json'])
      copyFileSync(new URL('../src/market/independent-series/'+file,import.meta.url),new URL(file,root));
  };
  restore();
  assert.equal(prices({},root).total,578);
  const data = JSON.parse(readFileSync(daily,'utf8'));
  data.series[0].days.push([...data.series[0].days[0]]);
  writeFileSync(daily,JSON.stringify(data));
  assert.throws(() => prices({},root));
  writeFileSync(daily,'{}');
  assert.throws(() => prices({},root));
  restore();
  writeFileSync(source,readFileSync(source,'utf8').replace('huggingface.co','example.org'));
  assert.throws(() => prices({},root));
  restore();
  rmSync(daily);
  assert.throws(() => prices({offset:25},root));
});
