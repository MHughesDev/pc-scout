import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { normalizeListing, type RawListing } from '@pc-scout/core';
import { defaultRule, type AlertRule } from '../src/alerts/rules.js';
import { backupInventory, restoreInventory } from '../src/inventory/backup.js';
import { Ledger, type CollectionRun } from '../src/inventory/ledger.js';
import { forgetOffer } from '../src/inventory/maintenance.js';

const at = Date.UTC(2026, 0, 1, 23);
const minute = 60_000;
const interval = 15 * minute;
const provider = 'ebay-us';
const sources = new Set([provider]);
const input = {
  name: 'Memory', enabled: true, intervalMinutes: 15,
  query: { mode: 'part', category: 'memory', currency: 'USD', includeProviders: [provider] },
};
function setup(db: Ledger, changes: Partial<AlertRule> = {}) {
  const { id } = db.saved.save(input, undefined, at, () => 0);
  const settings = db.alerts.settings(id);
  assert.equal(settings.rule.enabled, false);
  db.alerts.configure(id, { ...settings, rule: { ...defaultRule, enabled: true, ...changes } }, at);
  return id;
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-alert-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'inventory.sqlite');
}

function collect(db: Ledger, slot: number, rows: Partial<RawListing>[], matches = true, cached = false, truncated = false) {
  const now = at + slot * interval;
  const job = db.queue.claim(now)!;
  assert.ok(job);
  const listings = rows.map((patch, i) => {
    const row = normalizeListing({
      externalId: 'offer-' + i, title: '32GB DDR5', price: 190, currency: 'USD',
      condition: 'new', availability: 'active', url: 'https://store.merchant.org/kit', ...patch,
    }, { provider: { id: provider, tier: 'T1', name: 'Store', region: 'US' }, kind: 'part' })!;
    return { ...row, fetchedAt: new Date(now).toISOString() };
  });
  const matched = new Set(matches ? listings.map(l => l.id) : []);
  const run: CollectionRun = {
    id: job.runId, kind: 'part', mode: 'live', startedMs: now, finishedMs: now, outcome: 'completed',
    batches: new Map([[provider, listings]]),
    providers: [{
      providerId: provider, name: 'Store', tier: 'T1', cost: 'free_open', state: 'done', truncated,
      fetched: rows.length, kept: matched.size, postFiltered: rows.length - matched.size,
      elapsedMs: 1, pages: 1, rawReceived: rows.length, rejected: 0,
      quality: { requests: 1, cacheHits: Number(cached), sourceRows: rows.length, extractionRejected: 0,
        duplicates: 0, capped: 0, unavailable: 0, layoutErrors: 0, reasons: {} },
    }],
  };
  db.queue.finish(job, run, 0, () => 0, matched);
  return { run, job, matched };
}

test('matches survive restart, retries are idempotent, expiration and delayed stock returns stay distinct', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  try {
    setup(db);
    const { run, job, matched } = collect(db, 0, [{}, { externalId: 'offer-0' }]);
    assert.throws(() => db.queue.finish(job, run, 0, () => 0, matched), /Lease lost/);
    assert.equal(db.record(run).status, 'replay');
    assert.equal(db.alerts.page(undefined, at - 1).items.length, 0);
    const first = db.alerts.page(undefined, at).items;
    assert.equal(first.length, 1);
    assert.equal(first[0]?.change.kind, 'new');
    db.alerts.markRead(first[0]!.id, at);
    db.alerts.markRead(first[0]!.id, at + 1);
    assert.equal(db.alerts.page(undefined, at + interval).items[0]?.evidence, 'expired_window');
  } finally { db.close(); }
  const reopened = new Ledger(path, sources);
  try {
    collect(reopened, 1, [{ price: 160 }]);
    collect(reopened, 2, [{ price: 140 }]); // cooldown
    collect(reopened, 3, [{ price: 110 }], true, true); // mixed cache
    collect(reopened, 4, [{ availability: 'removed' }], false);
    collect(reopened, 5, []); // no matching rows cannot itself signal restock
    collect(reopened, 6, [{ price: 100 }]);
    const events = reopened.alerts.page(undefined, at + interval * 6).items;
    assert.deepEqual(events.map(x => x.change.kind), ['restock', 'drop', 'new']);
    assert.equal(events.at(-1)!.read, true);
    assert.equal(events[1]!.change.prior, 190);
    assert.equal(events[1]!.superseded, true);
  } finally { reopened.close(); }
});

test('rollback of an inbox write also rolls back checkpoint and samples', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  const sql = new DatabaseSync(path);
  try {
    setup(db);
    sql.exec(`CREATE TRIGGER stop_alert BEFORE INSERT ON alert_events
      BEGIN SELECT RAISE(ABORT, 'stop'); END`);
    assert.throws(() => collect(db, 0, [{}]), /stop/);
    assert.equal(db.summary().offers, 0);
    assert.equal(db.saved.list().items[0]!.lastRunMs, null);
    sql.exec('DROP TRIGGER stop_alert');
    collect(db, 1, [{}]); // expired lease recovered
    assert.equal(db.alerts.page(undefined, at + interval).items.length, 1);
  } finally { sql.close(); db.close(); }
});

test('a later withdrawal cancels a future auction reminder even after bids change', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  setup(db, { newOffers: false, deadlineMinutes: 15, cooldownMinutes: 0 });
  const endsAt = new Date(at + 60 * minute).toISOString();
  const rows = (bid: number) => [{ externalId: 'keep', auction: { currentBid: bid, endsAt } },
    { externalId: 'cancel', auction: { currentBid: bid, endsAt } }];
  collect(db, 0, rows(110));
  collect(db, 1, rows(130));
  collect(db, 2, [{ ...rows(130)[1], availability: 'removed' }], false);
  assert.equal(db.alerts.page(undefined, at + 44 * minute).items.length, 0);
  collect(db, 3, [rows(140)[0]!]);
  assert.equal(db.alerts.replay(at + 45 * minute).delivered, 1);
  const items = db.alerts.page(undefined, at + 45 * minute).items;
  assert.equal(items.length, 1);
  assert.equal(items[0]!.change.kind, 'deadline');
  assert.equal(items[0]!.change.deadline, Date.parse(endsAt));
  assert.equal(items[0]!.superseded, true);
});

test('quiet hours, search consent and deletion are enforced across backups and pagination', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  const copy = path + '.copy';
  const recovered = path + '.recovered';
  let id: string;
  try {
    id = setup(db, { quietStart: 1320, quietEnd: 60 });
    collect(db, 0, Array.from({ length: 31 }, () => ({})));
    assert.deepEqual(db.alerts.page(undefined, at).items, []);
    assert.equal(backupInventory(path, copy).counts.alert_events, 31);
  } finally { db.close(); }
  restoreInventory(copy, recovered);
  const book = new Ledger(recovered, sources);
  const sql = new DatabaseSync(recovered);
  try {
    const now = at + 2 * 60 * minute;
    // Refresh all watched offers at the end of quiet hours before publication.
    collect(book, 8, Array.from({ length: 31 }, () => ({})));
    assert.equal(book.alerts.replay(now).delivered, 31);
    const page = book.alerts.page(undefined, now);
    assert.equal(page.items.length, 30);
    assert.equal(book.alerts.page(page.next!, now).items.length, 1);
    assert.throws(() => book.alerts.page('bad', now));
    forgetOffer(sql, 1, Number(sql.prepare('SELECT latest FROM offers WHERE id=1').get()!.latest), () => {});
    assert.equal(book.alerts.page(undefined, now).next, null);
    book.saved.delete(id, 1);
    assert.deepEqual(book.alerts.page(undefined, now).items, []);
    assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { sql.close(); book.close(); }
});

test('partial stock cannot create a new alert or change the reference for a later drop', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  setup(db, { cooldownMinutes: 0 });
  collect(db, 0, [{ price: 200 }], true, false, true);
  assert.deepEqual(db.alerts.page(undefined, at).items, []);
  collect(db, 1, [{ price: 175 }]);
  collect(db, 2, [{ price: 90 }], true, false, true);
  assert.equal(db.alerts.page(undefined, at + 2 * interval).items[0]?.evidence, 'incomplete_read');
  collect(db, 3, [{ price: 120 }]);
  const events = db.alerts.page(undefined, at + 3 * interval).items;
  assert.deepEqual(events.map(item => item.change.kind), ['drop', 'new']);
  assert.equal(events[0]?.change.prior, 175);
});

test('queued reminders retract after deadline, catalog and withdrawal changes before replay', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  const sql = new DatabaseSync(path);
  t.after(() => { sql.close(); db.close(); });
  setup(db, { newOffers: false, deadlineMinutes: 10, cooldownMinutes: 60 });
  const row = (externalId: string, minutes: number): Partial<RawListing> => ({
    externalId, auction: { currentBid: 50, endsAt: new Date(at + minutes * minute).toISOString() },
  });
  const rows = [row('extension', 45), row('correction', 45), row('withdrawn', 45)];
  collect(db, 0, rows);
  const correction = sql.prepare(`SELECT d.offer_id AS id,d.id AS decision FROM product_decisions d
    JOIN offers o ON o.id=d.offer_id WHERE o.external_id='correction' AND d.active=1`).get()!;
  db.catalog.correct(Number(correction.id), Number(correction.decision), null);
  collect(db, 1, [row('extension', 90), rows[1]!, { ...rows[2], availability: 'discontinued' }]);
  const events = sql.prepare('SELECT facts FROM alert_events ORDER BY id').all().map(r => JSON.parse(String(r.facts)));
  assert.deepEqual(events.filter(e => e.status === 'retracted').map(e => e.reason).sort(),
    ['deadline_changed', 'explicit_discontinuation', 'identity_corrected']);
  assert.deepEqual(events.filter(e => e.status === 'queued').map(e => e.deadline), [at + 90 * minute]);
  assert.equal(db.alerts.page(undefined, at + 40 * minute).items.length, 0);
});

test('downtime replay publishes one eligible reminder once and withholds elapsed and stale auctions', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  setup(db, { newOffers: false, deadlineMinutes: 15, cooldownMinutes: 0 });
  const row = (externalId: string, duration: number) => ({ externalId,
    auction: { currentBid: 80, endsAt: new Date(at + duration * minute).toISOString() } });
  const active = row('active', 33);
  collect(db, 0, [active, row('elapsed', 19), row('stale', 33)]);
  collect(db, 1, [active]);
  db.close();
  const reopened = new Ledger(path, sources);
  t.after(() => reopened.close());
  const now = at + 20 * minute;
  assert.equal(reopened.alerts.page(undefined, now).items.length, 0);
  assert.deepEqual(reopened.alerts.replay(now), { delivered: 1, suppressed: 2, deferred: 0, more: false });
  assert.equal(reopened.alerts.replay(now).delivered, 0);
  const page = reopened.alerts.page(undefined, now);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]!.dueMs, at + 18 * minute);
  assert.deepEqual(page.audit!.map(row => row.reason), ['elapsed_deadline', 'expired_window']);
  assert.equal(reopened.alerts.page(undefined, now + interval).items[0]?.latestUrl, undefined);
});

test('a catalog correction during downtime, partial refresh and cached refresh cannot release alerts', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources, new Map([['US', 40]]));
  const sql = new DatabaseSync(path);
  t.after(() => { sql.close(); db.close(); });
  setup(db, { newOffers: false, deadlineMinutes: 10 });
  const auction = { currentBid: 55, endsAt: new Date(at + 60 * minute).toISOString() };
  collect(db, 0, [{ auction }, { auction }, { auction }]);
  collect(db, 1, [{ externalId: 'offer-0', auction }]);
  collect(db, 2, [{ externalId: 'offer-1', auction }], true, true);
  collect(db, 3, [{ externalId: 'offer-2', auction }], true, false, true);
  const correction = sql.prepare('SELECT offer_id AS offer,id FROM product_decisions WHERE active=1 ORDER BY id').get()!;
  db.catalog.correct(Number(correction.offer), Number(correction.id), null);
  const now = at + 51 * minute;
  assert.equal(db.alerts.replay(now).suppressed, 3);
  const page = db.alerts.page(undefined, now);
  assert.deepEqual(page.audit!.map(row => row.reason), ['expired_window', 'identity_corrected', 'incomplete_read']);
  assert.deepEqual(page.items, []);
});

test('overdue jobs honor revoked consent and replay receipts roll back atomically', t => {
  const path = fixture(t);
  const db = new Ledger(path, sources);
  const sql = new DatabaseSync(path);
  t.after(() => { sql.close(); db.close(); });
  const id = setup(db, { newOffers: false, deadlineMinutes: 15 });
  const auction = { currentBid: 100, endsAt: new Date(at + 20 * minute).toISOString() };
  collect(db, 0, [{ auction }, { auction }]);
  const now = at + 6 * minute;
  sql.exec(`CREATE TRIGGER stop_replay BEFORE UPDATE ON alert_events WHEN OLD.id=2
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  assert.throws(() => db.alerts.replay(now), /interrupted/);
  assert.equal(db.alerts.page(undefined, now).items.length, 0);
  sql.exec('DROP TRIGGER stop_replay');
  const settings = db.alerts.settings(id);
  db.alerts.configure(id, { ...settings, rule: { ...settings.rule, enabled: false } }, now);
  assert.equal(db.alerts.replay(now).suppressed, 2);
  assert.equal(db.alerts.page(undefined, now).items.length, 0);
  assert.equal(db.alerts.replay(now).suppressed, 0);
  assert.equal(db.alerts.page(undefined, now).audit![0]?.reason, 'disabled');
});

test('a queued target cannot survive a price reversal during quiet hours', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  setup(db, { quietStart: 1320, quietEnd: 60, target: 100, newOffers: false });
  collect(db, 0, [{ price: 75 }]);
  collect(db, 1, [{ price: 110 }]);
  assert.equal(db.alerts.page(undefined, at + interval).audit![0]?.reason, 'price_changed');
  assert.equal(db.alerts.replay(at + 8 * interval).delivered, 0);
});
