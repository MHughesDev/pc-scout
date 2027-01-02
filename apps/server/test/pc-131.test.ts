import test from 'node:test';
import assert from 'node:assert/strict';
import { freeze, type Item, type Candidate, type Manifest } from '../bench/identity/holdout.js';

function item(id: string, provider: string, mpn: string): Item {
  return { id, provider, family: 'family-' + id, seller: 'seller-' + id, category: 'memory',
    title: 'DDR5 2x16GB', condition: 'new', evidence: { brand: 'Maker', mpn } };
}
const candidate = (i: number, same: boolean, frame: Candidate['frame'] = 'candidate'): Candidate => ({
  left: item('left-' + i, 'p1', 'KIT-' + i), right: item('right-' + i, 'p2', 'KIT-' + i + (same ? '' : '-R')),
  frame, retrieved: frame !== 'retrieval', split: 'holdout',
});
const manifest = (...rows: Candidate[]): Manifest => ({
  version: 1, source: 'generated', edition: 'test-v1', permitted: true, expires: Date.UTC(2040,0,1), seed: 'seed-v1', rows,
});

test('fixed sample by stratum rejects expired scope, reversed duplicates and development leakage', () => {
  const a = candidate(1, true), b = candidate(2, false), c = candidate(3, false, 'near_miss');
  const input = manifest(a,b,c);
  assert.equal(freeze(input, 1).sample.length, 2);
  assert.equal(freeze(input, 1).pin, freeze(input, 1).pin);
  assert.throws(() => freeze({ ...input, expires: 1 }));
  assert.throws(() => freeze(manifest(a, { ...a, left: a.right, right: a.left })));
  for (const key of ['family', 'seller'] as const) {
    const testRow = { ...b, left: { ...b.left, [key]: a.left[key] } };
    assert.throws(() => freeze(manifest({ ...a, split: 'development' }, testRow)));
  }
  assert.throws(() => freeze(manifest({ ...a, left: { ...a.left, title: 'unsafe@example.org' } })));
});

import { adjudicate, packets, type Frozen, type Panel } from '../bench/identity/holdout.js';
function judgments(set: Frozen): Panel {
  return { pin: set.pin, judgments: set.sample.flatMap(({ id, row }) =>
    ['judge-a', 'judge-b'].map(reviewer => ({ reviewer, pair: id, support: ['mpn'] as ['mpn'],
      outcome: row.left.evidence.mpn === row.right.evidence.mpn ? 'same' as const : 'different' as const }))) };
}

test('review packets hide predictions, seller IDs and retrieval with independent, pinned judgments', () => {
  const set = freeze(manifest(candidate(1,true), candidate(2,false), candidate(3,true,'retrieval')));
  const packet = JSON.stringify(packets(set));
  assert.doesNotMatch(packet, /provider|seller|family|retriev|holdout|predicted|judge/);
  const panel = judgments(set);
  assert.ok(adjudicate(set, panel).every(r => !r.unresolved));
  assert.throws(() => adjudicate(set, { ...panel, pin: 'different' }));
  assert.throws(() => adjudicate(set, { ...panel, judgments: panel.judgments.concat(panel.judgments[0]!) }));
  panel.judgments[0]!.support = ['gtin'];
  assert.throws(() => adjudicate(set, panel));
  panel.judgments[0]!.support = ['mpn'];
  panel.judgments[0]!.outcome = 'insufficient';
  panel.judgments.pop();
  const result = adjudicate(set, panel);
  assert.equal(result[0]!.unresolved, 'disagreed');
  assert.equal(result[2]!.unresolved, 'pending');
  assert.equal(result[0]!.label, null);
});

import { evaluateHoldout } from '../bench/identity/holdout-report.js';
test('score only supported strata and count retrieval misses independently without publishing identifiers', () => {
  const input = manifest(candidate(1,true), candidate(2,false), candidate(3,true,'retrieval'), candidate(4,true,'near_miss'));
  const set = freeze(input);
  const summary = evaluateHoldout(input, judgments(set));
  assert.equal(summary.adjudicated, 4);
  const cell = summary.strata.find(s => s.stratum.startsWith('candidate'))!;
  assert.equal(cell.precision?.n, 1);
  assert.equal(cell.recall?.d, 1);
  assert.ok(cell.recall!.wilson95[0]! < 0.5);
  assert.equal(summary.strata.find(s => s.stratum.startsWith('near_miss'))?.precision, null);
  assert.equal(summary.strata.find(s => s.stratum.startsWith('retrieval'))?.missedCandidates, 1);
  assert.doesNotMatch(JSON.stringify(summary), /left-|right-|KIT-|judge-|family-|seller-|DDR5|merchant.org/);
  input.rows[0]!.right.title = 'changed after review';
  assert.throws(() => evaluateHoldout(input, judgments(set)));
});

test('false links, missed links and disputed labels are separate counters', () => {
  const input = manifest(candidate(1,true), candidate(2,false), candidate(3,true));
  const set = freeze(input), panel = judgments(set);
  for (const j of panel.judgments) {
    j.outcome = j.outcome === 'same' ? 'different' : 'same';
    if (j.pair === set.sample.find(p => p.row.left.id === 'left-3')!.id && j.reviewer === 'judge-a') j.outcome = 'same';
  }
  const [s] = evaluateHoldout(input, panel).strata;
  assert.deepEqual([s!.falseLinks,s!.missedLinks,s!.disagreements], [1,1,1]);
  assert.equal(s!.agreement!.d, 3);
});

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('private CLI creates a blind packet once and emits counts or a generic refusal only', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc131-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'private-frame.json'), packet = join(dir, 'blind.json');
  const tool = fileURLToPath(new URL('../bench/identity/private-cli.ts', import.meta.url));
  const execute = () => spawnSync(process.execPath, ['--import', 'tsx', tool, 'blind', path, packet],
    { encoding: 'utf8' });
  writeFileSync(path, JSON.stringify(manifest(candidate(1,true))));
  const ok = execute();
  assert.equal(ok.status, 0);
  assert.deepEqual(JSON.parse(ok.stdout), { frame: 1, eligible: 1, sampled: 1 });
  assert.doesNotMatch(ok.stdout, /DDR5|KIT-/);
  const original = readFileSync(packet, 'utf8');
  assert.match(original, /KIT-/);
  const again = execute();
  assert.equal(again.status, 1);
  assert.doesNotMatch(again.stderr, /private-frame|pc131-|DDR5|KIT-/);
  assert.equal(readFileSync(packet, 'utf8'), original);
});
