import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { checkedText, fetchPinned, sha } from '../src/components/dmi/intake.js';
import { registerComponents } from '../src/components/routes.js';
import { parseProject } from '../src/components/dmi/tables.js';
import { readEdition, searchEdition, stage } from '../src/components/dmi/snapshot.js';

const example = [
  '| MFG | Name | GHz | Count | Report |',
  '|-----|------|-----|-------|--------|',
  '| A | Part | 3.40 | 4 | [report](secret) |',
  '| A | Part | 3.40 | 4 | [report](other) |',
  '| A | Part | 3.60 | 2 | [report](secret) |',
  '',
  '| MFG | Name | Size | Type | MT/s | Count | Report |',
  '|-----|------|------|------|------|-------|--------|',
  '| B | 1234567890123 | 8 GB | DDR4 | 3200 | 8 | [report](secret) |',
  '| B | Stick | 8192 MB | DDR4 |  | 1 | [report](secret) |',
  '',
  '| MFG | Name | Wh | Type | Count | Probe |',
  '|-----|------|----|------|-------|-------|',
  '| C | Cell | 54.0 | Li-ion | 2 | [id](secret) |',
].join('\n');

test('DMI drops report fields, preserves differing rows, raw units and absent measurements', () => {
  const tables = parseProject('bsd', example);
  assert.doesNotMatch(JSON.stringify(tables), /report|secret|123456789|other/);
  assert.deepEqual(tables.map(t => [t.input, t.rows.length, t.duplicates, t.excluded]),
    [[3,2,1,0], [2,1,0,1], [1,1,0,0]]);
  assert.deepEqual(tables[0].rows.map(r => r.fields.GHz), ['3.40','3.60']);
  assert.deepEqual(tables[1].rows[0].fields, { Size: '8192 MB', Type: 'DDR4', 'MT/s': null, Count: '1' });
});

test('DMI detects missing groups, unexpected headers, column shifts and unreviewed units', () => {
  for (const text of [example.split('\n\n')[0], example.replace('Count','Sales'),
    example.replace('54.0','54.0|5.0'), example.replace('54.0','54.0V'),
    example.replace('8192 MB', '8 GiB'), example.replace('DDR4', 'DDR9')]) {
    assert.throws(() => parseProject('linux', text));
  }
});

test('DMI byte pins and deadlines stop truncation, throttling and stalled body reads', async () => {
  const headers = { 'content-type': 'application/vnd.github.raw+json; charset=utf-8' };
  const pin = { bytes: 3, digest: sha(Buffer.from('abc')) };
  const controller = new AbortController();
  const read = res => checkedText(res, pin, controller.signal);
  assert.equal(await read(new Response('abc', { headers })), 'abc');
  for (const body of ['abcx','ab','abd']) await assert.rejects(read(new Response(body, { headers })));
  await assert.rejects(read(new Response('abc', { headers, status: 206 })));
  let calls = 0;
  await assert.rejects(fetchPinned(async (url, init) => {
    calls++;
    assert.match(String(url), /^https:\/\/api\.github\.com\/repos\/linuxhw\/DMI\/contents\/LICENSE\?ref=[a-f0-9]{40}$/);
    assert.equal(init.redirect, 'error');
    return new Response('do not echo', { status: 429, headers: { 'retry-after': '900' } });
  }), /refused/);
  assert.equal(calls, 1);
  const pending = read(new Response(new ReadableStream(), { headers }));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('DMI reopens all reviewed rows and refuses to overwrite conflicting bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dmi-'));
  try {
    const file = join(dir, 'data.br');
    const rows = readEdition();
    const first = stage(rows, file);
    assert.equal(first.added, 4148);
    assert.equal(first.labelsInMultipleProjects, 420);
    assert.deepEqual(first.coverage.map(t => t.retained), [250,247,235,247,247,240,2682]);
    assert.equal(first.coverage.reduce((n, t) => n + t.input, 0), 4211);
    assert.equal(first.coverage.reduce((n, t) => n + t.excluded, 0), 34);
    assert.equal(first.coverage.reduce((n, t) => n + t.duplicates, 0), 29);
    assert.equal(stage(readEdition(file), file).added, 0);
    assert.doesNotMatch(JSON.stringify(rows), /https?:|github|probe|report|serial|@/i);
    assert.throws(() => stage(rows.slice(1), file));
    assert.equal(searchEdition(readEdition(file))({ source: 'lscpu' }).total, 2682);
    writeFileSync(file, 'different');
    assert.throws(() => stage(rows, file));
    assert.equal(readFileSync(file, 'utf8'), 'different');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('DMI API serves bounded local pages with source credits and full matching count', async () => {
  const app = Fastify();
  registerComponents(app);
  try {
    const first = (await app.inject('/api/components/dmi?q=M471%20samsung&group=memory&limit=1')).json();
    assert.equal(first.total, 89);
    assert.equal(first.items.length, 1);
    assert.equal(first.items[0].source, 'linux');
    assert.equal(first.sources.length, 3);
    assert.equal(first.license.id, 'CC-BY-4.0');
    const second = (await app.inject('/api/components/dmi?q=M471%20samsung&group=memory&limit=1&offset=1')).json();
    assert.notDeepEqual(first.items, second.items);
    const cpu = (await app.inject('/api/components/dmi?q=1135G7&source=lscpu')).json();
    assert.equal(cpu.items[0].fields.Cores, '8');
    assert.equal(cpu.items[0].fields.Count, undefined);
    for (const q of ['source=nope', 'group=disk', 'limit=0', 'limit=51', 'offset=-1', 'q=' + 'x'.repeat(101)]) {
      assert.equal((await app.inject('/api/components/dmi?' + q)).statusCode, 400);
    }
  } finally { await app.close(); }
});
