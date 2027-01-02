import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacityBytes,driveBook } from '../src/storage-models/configurations.js';
test('PC-125 nominal capacities retain their unit basis and reconcile across all pages', () => {
  assert.equal(capacityBytes('1 TB'),'1000000000000');
  assert.equal(capacityBytes('1 TiB'),'1099511627776');
  assert.equal(capacityBytes('0.5 TB'),capacityBytes('500 GB'));
  assert.equal(capacityBytes('0.1 GiB'),null);
  const {summary,find} = driveBook();
  assert.deepEqual([summary.groups,summary.multiSize,summary.reports],[7999,420,229467]);
  const q = {kind:'NVMe' as const,maker:'Samsung',model:'SSD 970 EVO Plus'};
  assert.equal(find(q).group,null);
  assert.equal(find(q).sizes.length,4);
  assert.equal(find({...q,size:'500 GB'}).group?.reports,1213);
  assert.equal(find({...q,size:'500 GiB'}).group,null);
  assert.equal(find({...q,kind:'SSD',size:'500 GB'}).group,null);
});
