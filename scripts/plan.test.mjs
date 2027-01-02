import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { brief, firstWave, stageRows, parsePlan, readChapters } from './plan.mjs';

const root = new URL('../', import.meta.url);
const chapters = readChapters();
const plan = parsePlan(chapters);
const master = readFileSync(new URL('MASTER_BUILD_PLAN.md', root), 'utf8');

test('each planned PR has an assignment with its own branch, requirements and three commits', () => {
  assert.deepEqual(plan.map(r => r.id), Array.from({ length: 165 }, (_, i) => 72 + i));
  for (const r of plan) {
    const message = brief(r);
    for (const value of [r.path, r.owner, r.acceptance, r.evidence, 'codex/pc-' + r.id + '-claim'])
      assert.ok(message.includes(value), value);
    r.tasks.forEach((task, i) => assert.ok(message.includes('PC-' + r.id + '.' + (i + 1) + ' ' + task)));
  }
});

test('initial assignments and access counts agree with the master tables', () => {
  const opening = master.split('### First parallel assignments')[1].split('### Access and scheduling')[0];
  const listed = [...opening.matchAll(/^\| PC-(\d+) \|/gm)].map(m => Number(m[1]));
  assert.deepEqual(listed.sort((a, b) => a - b), firstWave(plan).map(r => r.id));
  for (const gate of new Set(plan.map(r => r.gate))) {
    const count = plan.filter(r => r.id <= 171 && r.gate === gate).length;
    assert.ok(master.includes('| `' + gate + '` | ' + count + ' |'), gate);
  }
});

test('new stages cover exactly the follow-up backlog, in dependency order, with accurate access counts', () => {
  const rows = plan.filter(r => r.id >= 172 && r.id <= 204);
  const stages = [1, 2, 3, 4].map(n => stageRows(plan, n));
  assert.deepEqual(stages.flat(), rows);
  const [prior] = master.split('## Historical plan');
  const doc = chapters['docs/plan/AGGREGATION.md'];
  for (const [i, stage] of stages.entries()) {
    const lines = doc.split('## Stage ' + (i + 1) + ' ·')[1].split('## Stage')[0];
    assert.deepEqual([...lines.matchAll(/^\| PC-(\d+) /gm)].map(m => Number(m[1])), stage.map(r => r.id));
    assert.ok(stage.every(row => row.depends.every(n => n < row.id)));
    assert.ok(prior.includes(stage[0].id + '–' + stage.at(-1).id));
  }
  assert.ok(stages[0].every(r => r.depends.every(n => n <= 171)));
  for (const gate of new Set(rows.map(r => r.gate))) {
    assert.ok(prior.includes('| `' + gate + '` | ' + rows.filter(r => r.gate === gate).length + ' |'), gate);
  }
  assert.throws(() => stageRows(plan, 11), /Unknown stage/);
});

test('AWS and distribution briefs cover all new assigned tasks and preserve release gates', () => {
  const rows = plan.filter(row => row.id >= 205);
  const stages = [5, 6, 7, 8, 9, 10].map(n => stageRows(plan, n));
  assert.deepEqual(stages.flat(), rows);
  const doc = chapters['docs/plan/DISTRIBUTION.md'];
  const table = master.split('## AWS website')[1].split('## Historical plan')[0];
  for (const [index, stage] of stages.entries()) {
    const lines = doc.split('## Stage ' + (index + 5) + ' ·')[1].split('## Stage')[0];
    assert.deepEqual([...lines.matchAll(/^\| PC-(\d+) /gm)].map(m => Number(m[1])), stage.map(r => r.id));
    assert.ok(table.includes(stage[0].id + '–' + stage.at(-1).id));
    assert.ok(stage.every(row => row.depends.every(n => n < row.id)));
  }
  for (const gate of new Set(rows.map(r => r.gate))) {
    assert.ok(table.includes('| `' + gate + '` | ' + rows.filter(r => r.gate === gate).length + ' |'), gate);
  }
  for (const id of [217, 218, 219, 233, 234, 235, 236]) assert.ok(rows.find(r => r.id === id).depends.includes(204));
  assert.ok(rows.every(r => brief(r).includes('No external posts')));
});

test('the catalog assigns every part category to a single primary work item', () => {
  const source = readFileSync(new URL('packages/core/src/taxonomy/categories.ts', root), 'utf8');
  const categories = source.split('export const PART_CATEGORIES = [')[1].split('] as const')[0];
  const keys = [...categories.matchAll(/^\s*'([^']+)'/gm)].map(m => m[1]);
  assert.ok(keys.length);
  for (const key of keys) {
    const owners = plan.filter(r => r.id >= 121 && r.id <= 129 && r.owner.includes('`' + key + '`'));
    assert.equal(owners.length, 1, key);
  }
});

test('all workstream chapters and their local cross-references resolve', () => {
  for (const [path, doc] of Object.entries(chapters)) {
    assert.ok(master.includes('](' + path + ')'));
    for (const [, link] of doc.matchAll(/\]\(([^)]+)\)/g)) {
      const url = new URL(link, new URL(path, root));
      if (url.protocol === 'file:') assert.ok(existsSync(url), link);
    }
  }
});

test('missing work, conflicting claims, bad gates, incomplete tasks and dependency loops fail validation', () => {
  const path = 'docs/plan/OPERATIONS.md';
  const row = chapters[path].split('\n').find(s => s.startsWith('| PC-72 '));
  for (const [bad, error] of [
    ['', /Missing/], [row + '\n' + row, /duplicate/],
    [row.replace('offline', 'unlimited'), /invalid row/],
    [row.replace('3. ', ''), /three ordered commits/],
    [row.replace('66,70', '999'), /Unknown dependency/],
    [row.replace('66,70', '73'), /cycle/],
  ]) {
    assert.throws(() => parsePlan({ ...chapters, [path]: chapters[path].replace(row, bad) }), error);
  }
});
