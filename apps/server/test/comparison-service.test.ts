import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indices, reconcile } from '../src/market/comparison/index.mjs';

const row = { seller:'shop',item:'kit8',region:'DE',date:'2026-07-01',currency:'EUR',basis:'whole-kit',cents:9000 };
const input = { source:'geizhals-de', review:'synthetic', rights:'free-local-comparison-and-history',
  until:'2026-10-01', direct:[row], syndicated:[{...row, sourceId:'ref'}] };
const at = '2026-09-30';

test('anonymous lows and multiple redirects cannot inflate direct coverage', () => {
  const data = {...input,syndicated:[...input.syndicated, {...row,sourceId:'another'},
    {...row,sourceId:'title',seller:null,item:null,title:'kit8'}, {...row,sourceId:'partial',seller:null},
    {...row,sourceId:'later',date:'2026-07-02'}, {...row,sourceId:'other',basis:'unit'},
    {...row,sourceId:'bad',currency:'GBP'}]};
  const r = reconcile(data,at);
  assert.deepEqual(r.syndicated,{input:7,rejected:2,duplicates:1,conflicts:0,retained:4});
  assert.deepEqual([r.retailerBacked,r.anonymous,r.exact,r.additional,r.directAdditions],[3,1,1,2,0]);
  assert.deepEqual(reconcile(data,at),r);
  assert.throws(() => reconcile(data,'2026-10-02'));
  assert.throws(() => reconcile({...data,rights:'affiliate'},at));
  assert.throws(() => reconcile({...data,source:'unknown'},at));
});

test('different prices stay separate and internally contradictory rows are quarantined', () => {
  const changed = {...row,cents:9100};
  assert.equal(reconcile({...input,direct:[changed]},at).disagreement,1);
  const a = reconcile({...input,direct:[changed,row]},at);
  assert.deepEqual([a.ambiguous,a.exact,a.additional,a.direct.conflicts],[1,0,0,2]);
  const b = reconcile({...input,syndicated:[...input.syndicated,{...changed,sourceId:'third'}]},at);
  assert.deepEqual([b.syndicated.conflicts,b.retailerBacked,b.additional],[2,0,0]);
});

test('the pinned series retain all 616 cells and keep launch premium distinct from chained comparisons', () => {
  const keys = new Set();
  for (const index of ['gpu','cpu','gpu-launch','ddr4','ddr5','nvme','hdd']) {
    const result = indices({index});
    assert.equal(result.cells,616);
    assert.equal(result.rows.length,88);
    result.rows.forEach((r,i) => {
      assert.equal(r.date,new Date(Date.UTC(2026,9,i+1)).toISOString().slice(0,10));
      assert.equal(r.chained === null,index === 'gpu-launch');
      assert.equal(r.level === null,index === 'cpu' || index === 'gpu');
      keys.add(index+'/'+r.date);
    });
  }
  assert.equal(keys.size,616);
  const end = indices({index:'ddr5',from:'2026-12-27'});
  assert.equal(end.rows[0].level,18.7498);
  assert.equal(end.rows[0].unit,'$/GB');
  assert.deepEqual(end,indices({index:'ddr5',from:'2026-12-27'}));
  assert.throws(() => indices({index:'gpu',from:'2026-10-33'}));
  assert.throws(() => indices({index:'invalid'}));
});
