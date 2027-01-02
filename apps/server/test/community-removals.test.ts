import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeListing } from '@pc-scout/core';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { enrollInventory, publish, recover } from '../src/inventory/archive.js';
import { backupInventory } from '../src/inventory/backup.js';
import { communityRemovals } from '../src/inventory/community-removals/index.js';

const provider = 'r-hardwareswap';
const other = 'r-homelabsales';
const notice = { provider, post:'abc123', receivedMs:50, dueMs:100 };
const action = 'apply-authorized-removals' as const;

test('reject unscoped authority, malformed requests, unenrolled storage and personal content', () => {
  const db = openDatabase(':memory:');
  try {
    for (const patch of [{post:'private/user'}, {provider:'ebay-us'}, {dueMs:40}, {receivedMs:500},
      {author:'private'}, {post:'A B'}, {dueMs:NaN}])
      assert.throws(() => communityRemovals(db,[notice,{...notice,...patch}],200));
    assert.throws(() => communityRemovals(db,[notice],200,{action,purgeCopies:()=>true}), /enrolled/);
  } finally { db.close(); }
});

test('scope, external cache confirmation, alert cleanup and enforced removal after guarded recovery', t => {
  const root = mkdtempSync(join(tmpdir(),'remove-post-'));
  const path = join(root,'private.sqlite'), witness = join(root,'witness'), objects = join(root,'store');
  const dest = join(root,'restored'), copy = join(root,'prior.sqlite');
  const prior = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
  t.after(() => {
    if (prior === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = prior;
    rmSync(root,{recursive:true,force:true});
  });
  mkdirSync(objects);
  for (const name of ['market/data/2026-W41.json','energy/data/manifest.json']) {
    mkdirSync(join(root,name,'..'),{recursive:true});
    writeFileSync(join(root,name),'{}');
  }
  const ledger = new Ledger(path,new Set([provider,other]));
  try {
    for (const [i,source] of [provider,provider,other].entries()) {
      const item = normalizeListing({externalId:notice.post,url:'https://www.reddit.com/r/test/comments/abc123/',
        title:'DDR5 memory 2x16GB', category:'memory', price:100, identifiers:{upc:'036000291452'}},
        {provider:{id:source, name:source,tier:'T1',region:'US'},kind:'part'})!;
      item.fetchedAt = new Date(i+1).toISOString();
      assert.equal(ledger.record({
        id:'run'+i, mode:'live', kind:'part', startedMs:i+1, finishedMs:i+1, outcome:'completed',
        providers:[{providerId:source,name:source,tier:'T1',cost:'free_quota',state:'done',pages:1,
          elapsedMs:0,fetched:1,kept:1}],batches:new Map([[source,[item]]]),
      }).observed,1);
    }
  } finally { ledger.close(); }
  const before = openDatabase(path);
  before.exec(`INSERT INTO saved_searches(id,owner,revision,format,name,query,interval_min,enabled,status)
    VALUES('s','local',1,1,'demo','{}',30,0,'paused');
    INSERT INTO alert_rules VALUES('s',1,'{}');
    INSERT INTO alert_events(search_id,offer_id,sample_id,kind,change_key,created_ms,due_ms,title,facts)
    VALUES('s',1,1,'new',1,1,1,'sample','{}');`);
  before.close();
  process.env.PC_SCOUT_ARCHIVE_WITNESS = witness;
  enrollInventory(path);
  publish(path,objects,undefined,root);
  backupInventory(path,copy);
  const db = openDatabase(path);
  try {
    const queue = [notice,{...notice,receivedMs:45}];
    const preview = communityRemovals(db,queue,200);
    assert.equal(preview.pending,1);
    assert.equal(preview.duplicates,1);
    assert.equal(preview.overdue,1);
    assert.equal(preview.oldestOutstandingMs,45);
    assert.equal(communityRemovals(db,queue,200,{action,purgeCopies:()=>false}).blocked,1);
    const cache = new Map([['abc123','temporary']]);
    const result = communityRemovals(db,queue,200,{action,purgeCopies:(_,post)=>cache.delete(post)});
    assert.equal(cache.size,0);
    assert.equal(result.removed,1);
    assert.equal(result.observations,2);
    assert.equal(result.unresolved,0);
    assert.equal(result.oldestOutstandingMs,null);
    assert.doesNotMatch(JSON.stringify(result), /abc123|hardwareswap/);
    assert.equal(communityRemovals(db,queue,200,{action,purgeCopies:()=>true}).alreadyAbsent,1);
    assert.equal(db.prepare('SELECT count(*) n FROM alert_events').get()!.n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM product_decisions WHERE offer_id=1').get()!.n,0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally { db.close(); }
  assert.throws(() => openDatabase(copy),/Older/);
  assert.throws(() => recover(objects,dest),/No current/);
  publish(path,objects,undefined,root);
  recover(objects,dest);
  const restored = new Ledger(join(dest,'inventory.sqlite'),new Set([provider,other]));
  try {
    assert.equal(restored.summary().observations,1);
    assert.equal(restored.inventory({provider}).items.length,0);
    assert.equal(restored.inventory({provider:other}).items.length,1);
  } finally { restored.close(); }
});
