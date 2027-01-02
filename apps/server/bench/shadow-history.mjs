import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../src/inventory/database.ts';
import { exportPeriods, shadowHistory } from '../src/inventory/partitions/index.ts';

const day=86400000;
const root=mkdtempSync(join(tmpdir(),'shadow-test-'));
const db=openDatabase(':memory:');
try {
  db.exec("INSERT INTO offers(id,provider,external_id,first_ms,last_ms) VALUES(1,'shadow','local',1,259200000)");
  const run=db.prepare("INSERT INTO runs VALUES(?,?,?,'completed','part',1)");
  const observe=db.prepare(`INSERT INTO observations(id,offer_id,run_id,observed_ms,title,kind,format,amount,currency,snapshot)
    VALUES(?,1,?,?,'fixture','part','fixed',?,'USD',?)`);
  db.exec('BEGIN');
  for(let id=1;id<=400;id++) {
    const at=Math.floor((id-1)/100)*day;
    run.run('r'+id,at,at);
    observe.run(id,'r'+id,at,id,JSON.stringify({ price:id, title:'Synthetic kit '.repeat(40) }));
  }
  db.exec('UPDATE offers SET latest=400; COMMIT');
  for (const name of ['first','rebuild']) {
    const dir=join(root,name), start=performance.now();
    const {receipt,parts}=exportPeriods(db,dir,3*day);
    const elapsed=performance.now()-start;
    const ids=[], timings=[];
    let next;
    do {
      const t=performance.now();
      const page=shadowHistory(db,dir,receipt,1,30,next);
      timings.push(performance.now()-t);
      ids.push(...page.items.map(p=>p.id));
      if (!next) assert.equal(JSON.parse(page.items[0].document).price,400);
      next=page.next;
    } while(next);
    assert.deepEqual(ids,db.prepare('SELECT id FROM observations ORDER BY observed_ms DESC,id DESC').all().map(r=>r.id));
    console.log(JSON.stringify({name,ms:elapsed,indexedBytes:parts.reduce((n,p)=>n+p.bytes,0),
      payloadBytes:db.prepare('SELECT sum(length(snapshot)) bytes FROM observations WHERE observed_ms<?').get(3*day).bytes,
      pages:timings.length,p95:Math.max(...timings),differences:0}));
  }
} finally { db.close(); rmSync(root,{recursive:true,force:true}); }
