import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectRun } from '../src/inventory/collect.js';
import { Ledger, writeProfile } from '../src/inventory/ledger.js';
import { run, sources } from './valuation-fixture.js';

test('opt-in write profile isolates the transaction and reveals no stored values', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const event = run('private-run');
    const profile = writeProfile();
    const record = () => ledger.record(event, undefined, undefined, undefined, profile);
    assert.equal(record().observed, 1);
    assert.ok(profile.transactionMs >= profile.catalogMs + profile.projectionMs + profile.commitMs);
    assert.ok(Object.values(profile).every(ms => Number.isFinite(ms) && ms >= 0));
    assert.ok(profile.transactionMs > 0);
    const first = { ...profile };
    assert.equal(record().status, 'replay');
    assert.deepEqual(profile, first);
  } finally { ledger.close(); }
});


test('staging separates rejected, repeated and cached rows across chunks and hides incomplete writes', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const event = run('staged');
    const good = event.batches.get('shop')![0]!;
    const rows = [good, { ...good, url: 'bad' }, good, { ...good, externalId: 'other' }];
    assert.throws(() => ledger.beginStage(event, 0));
    assert.throws(() => ledger.beginStage({ ...event, mode: 'fixtures' }));
    for (const chunk of [1, 2, 500]) {
      const stage = ledger.beginStage(event, chunk);
      stage.append('shop', rows);
      assert.ok(stage.bytes() > 0);
      assert.equal(ledger.summary().runs, 0);
      assert.throws(() => stage.complete(event, undefined, undefined, () => { throw new Error('abort'); }));
      assert.equal(ledger.summary().runs, 0);
      assert.throws(() => stage.complete(event));
    }
    const stage = ledger.beginStage(event, 1);
    stage.append('shop', rows);
    assert.deepEqual(stage.complete(event), { status: 'stored', observed: 2, rejected: 1 });
    assert.equal(ledger.recentRuns()[0]!.providers[0]!.repeated, 1);
    const cache = ledger.beginStage({ ...event, id: 'cache' });
    cache.append('shop', rows);
    event.providers[0]!.quality!.cacheHits = 1;
    assert.equal(cache.complete(event).observed, 0);
    assert.equal(ledger.summary().observations, 2);
    assert.equal(ledger.catalog.decisions(1).length, 1);
  } finally { ledger.close(); }
});

test('streaming switches at row 501 and only commits on a terminal event', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const event = run('stream');
    const collect = collectRun(ledger, event, () => assert.fail());
    const rows = event.batches.get('shop')!;
    collect({ type: 'provider.status', status: event.providers[0]! });
    collect({ type: 'results.batch', providerId: 'shop', listings: Array(500).fill(rows[0]) });
    collect({ type: 'results.batch', providerId: 'shop', listings: rows });
    assert.equal(ledger.summary().runs, 0);
    const terminal = { type: 'search.error', fatal: true, message: '' } as const;
    assert.equal(collect(terminal)?.observed, 1);
    assert.equal(collect(terminal), undefined);
    assert.equal(ledger.recentRuns()[0]!.providers[0]!.repeated, 500);
    assert.equal(ledger.recentRuns()[0]!.outcome, 'error');
  } finally { ledger.close(); }
});

test('a failed stage cannot finalize even previously validated rows', () => {
  const ledger = new Ledger(':memory:', sources);
  try {
    const event = run('refuse');
    const stage = ledger.beginStage(event, 1);
    const row = event.batches.get('shop')![0]!;
    stage.append('shop', [row]);
    const oversized = { ...row, flags: ['x'.repeat(300_000)] } as typeof row;
    assert.throws(() => stage.append('shop', [oversized]), /Oversized/);
    assert.throws(() => stage.complete(event), /Closed/);
    assert.equal(ledger.summary().runs, 0);
  } finally { ledger.close(); }
});
