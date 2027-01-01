import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { registerMarket } from '../src/market/index.js';
import { catalogFolder, installCatalog, loadCatalog, reserveDownload } from '../src/market/catalog/store.js';
import { catalogPage, registerCatalog } from '../src/market/catalog/routes.js';

const text = readFileSync(new URL('../src/market/catalog/2027-01-01.csv', import.meta.url), 'utf8');
const sample = [text.split('\n')[0], text.split('\n').find(s => s.includes(',PVV532G60C36AK,'))].join('\n') + '\n';
const day = (date: string) => Date.parse(date + 'T12:00:00Z');
const now = day('2027-04-30');
const args = (csv: string, count = 1) =>
  [Buffer.from(csv), createHash('sha256').update(csv).digest('hex'), count] as const;
function entry(date: string, ask = '432.50') {
  return sample.replace('2027-01-01', date).replace(',459.99,', ',' + ask + ',');
}
function folder(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-catalog-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test('Market serves the dated catalog separately, including kit layout, article credit, and precise asking prices', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerMarket(app, null);
  const get = (q = '') => app.inject('/api/market/catalog' + q);
  const result = (await get()).json();
  assert.equal(result.observations, 209);
  assert.equal(result.excluded, 1);
  assert.equal(result.items.length, 25);
  assert.equal(result.license, 'CC BY 4.0');
  assert.equal(result.date, '2027-01-01');
  assert.equal(result.source, 'https://techfuelhq.com/data/pc-parts-deal-finder/');
  const ram = (await get('?category=ram&q=DDR5%202%20%C3%97%2016GB')).json();
  assert.equal(ram.total, 20);
  assert.equal(ram.items[0].mpn, 'PVV532G60C36AK');
  assert.equal(ram.items[0].cents, 45999);
  assert.equal((await get('?q=DDR5%202x16GB&maxCents=45998')).json().total, 0);
  assert.equal((await get('?q=PVV532G60C36AK')).json().total, 1);
  assert.equal((await get('?q=N82E16822108832')).json().total, 0);
  assert.equal((await get('?category=ram&order=name&offset=25')).json().items.length, 20);
  assert.equal((await get('?date=2026-12-31')).statusCode, 404);
  assert.equal((await get('?date=bad')).statusCode, 400);
  assert.equal((await get('?maxCents=0.4')).statusCode, 400);
  assert.equal((await get('?category=cpu')).statusCode, 400);
  assert.equal((await app.inject('/api/market')).json().coverage.observations, 68376);
});

test('only one download reservation a UTC day, even after reopen, backward clock or failure', t => {
  const dir = folder(t);
  const midnight = Date.parse('2027-01-03');
  assert.equal(reserveDownload(dir, midnight - 2), true);
  assert.equal(reserveDownload(dir, midnight - 1), false);
  assert.equal(reserveDownload(dir, midnight), true);
  assert.equal(reserveDownload(dir, midnight - 1), false);
  assert.equal(reserveDownload(dir, midnight + 1), false);
});

test('count mismatches, bundle changes and date collisions cannot replace or duplicate history', t => {
  const dir = folder(t);
  assert.equal(installCatalog(...args(text, 210), dir, now).added, 0);
  assert.throws(() => installCatalog(...args(sample), dir, now), /Conflicting/);
  assert.throws(() => installCatalog(...args(entry('2026-12-29')), dir, now), /Obsolete/);
  const next = args(entry('2027-01-02'));
  assert.throws(() => installCatalog(...args(entry('2027-01-02'), 2), dir, now), /Incomplete/);
  assert.equal(installCatalog(...next, dir, now).added, 1);
  assert.equal(installCatalog(...next, dir, now).added, 0);
  assert.throws(() => installCatalog(...args(entry('2027-01-02', '1.00')), dir, now), /Conflicting/);
  assert.equal(readdirSync(dir).filter(f => f.endsWith('.json')).length, 1);
  writeFileSync(join(dir, '.pending-test'), 'interrupted download');
  writeFileSync(join(dir, '2027-01-03.json'), '{');
  const archive = loadCatalog(dir, now);
  assert.equal(archive.ignored, 1);
  assert.equal(archive.days[0]?.rows[0]?.cents, 43250);
  assert.equal(archive.days.length, 2);
});

test('matching items retain gaps across restarts and never use later or changed variants as earlier evidence', t => {
  const dir = folder(t);
  for (const csv of [
    entry('2027-01-02').replace('PVV532G60C36AK', 'PVV532G600C36K'),
    entry('2027-01-03').replace('32GB (2x16GB)', '32GB (1x32GB)'),
    entry('2027-01-04', '423.45'),
  ]) installCatalog(...args(csv), dir, now);
  const archive = loadCatalog(dir, now);
  const latest = catalogPage(archive, {})!;
  assert.equal(latest.observations, 212);
  assert.deepEqual(latest.items[0]!.history, [
    { date: '2027-01-01', cents: 45999 }, { date: '2027-01-04', cents: 42345 },
  ]);
  assert.equal(catalogPage(archive, { q: 'PVV532G60C36AK', date: '2027-01-01' })?.items[0]?.history.length, 1);
  assert.equal(catalogPage(archive, { date: '2027-01-02' })?.items[0]?.history.length, 1);
});

test('a running API reloads atomic installs, reports invalid downloads and falls back on read errors', async t => {
  const base = folder(t);
  const dir = catalogFolder(base);
  const app = Fastify();
  t.after(() => app.close());
  registerCatalog(app, dir, () => now);
  const read = async () => (await app.inject('/api/market/catalog')).json();
  assert.equal((await read()).observations, 209);
  // Only valid publications can displace the current day.
  installCatalog(...args(entry('2027-04-29')), dir, now);
  assert.equal((await read()).date, '2027-04-29');
  assert.equal((await read()).observations, 210);
  writeFileSync(join(dir, '2027-04-30.json'), 'bad');
  assert.equal((await read()).ignored, 1);
  renameSync(dir, join(base, 'saved'));
  writeFileSync(dir, 'not a directory');
  assert.equal((await read()).unavailable, true);
  assert.equal((await read()).observations, 210);
  assert.equal((await app.inject('/api/market/catalog?date=2027-04-28')).statusCode, 404);
});

test('old days remain on disk outside the bounded read window', t => {
  const dir = folder(t);
  for (let i = 1; i <= 33; i++) {
    const date = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
    installCatalog(...args(entry(date)), dir, now);
  }
  const archive = loadCatalog(dir, now);
  assert.equal(archive.days.length, 32);
  assert.equal(archive.days[0]?.date, '2027-02-03');
  assert.equal(archive.omitted, 2);
  assert.equal(readdirSync(dir).filter(name => name.endsWith('.json')).length, 33);
});
