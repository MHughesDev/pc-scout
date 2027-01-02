import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permission, type FeedApproval } from '../src/catalog/ebay-feed/permission.js';

const grant: FeedApproval = { product:'buy-feed-v1',marketplace:'EBAY_US',category:'123',
  scope:'private-comparison-and-history',redistribution:'none',cost:'free',
  from:'2026-12-01T00:00:00.000Z',until:'2027-01-01T00:00:00.000Z' };
const now = Date.parse('2026-12-05');

test('Feed approval is independent of Browse and limited to one dated US category', () => {
  permission(grant,now);
  for (const change of [{ product:'browse' },{ marketplace:'EBAY_CA' },{ category:'*' },{ scope:'lookup' },
    { redistribution:'allowed' },{ cost:'paid' },{ until:grant.from },{ from:grant.until }])
    assert.throws(() => permission({ ...grant, ...change },now));
  assert.throws(() => permission(grant,Date.parse(grant.until)));
});

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { MissingInterval, stageFeed } from '../src/catalog/ebay-feed/stage.js';

const a = 'upsert\t123\t0\t125.00\tKIT-A\n', b = 'upsert\t456\t9\t100.00\t\n';
const drop = 'withdraw\t123\t0\t\t\n';
const day = (n: number) => '2026-12-0'+n+'T00:00:00.000Z';
const digest = (bytes:Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function feed(n:number, body:string) {
  const bytes = gzipSync('operation\titem_id\tvariation_id\tprice_usd\tmpn\n' + body);
  return { kind:n===1?'base':'delta',category:grant.category,marketplace:grant.marketplace,bytes,
    sha256:digest(bytes),rows:body.split('\n').length-1,after:n===1?null:day(n-1),through:day(n),published:day(n) };
}

test('missing, reordered, truncated, conflicting and unbounded files produce no usable stage', () => {
  const first = feed(1,a), second = feed(2,b);
  const short = first.bytes.subarray(0,-1);
  const huge = gzipSync(Buffer.alloc(8*1024*1024+1));
  for (const files of [[], [second],[first,first],[first,second,second],[{...first,rows:2}],[{...first,category:'999'}],
    [{...first,bytes:short,sha256:digest(short)}],[{...first,bytes:huge,sha256:digest(huge)}],
    [{...first,sha256:'0'.repeat(64)}],[feed(1,a+a)],[feed(1,a.trim())],[feed(1,drop)],
    [first,feed(2,drop.replace('123','789'))],[first,feed(2,a.replace('125.00','1-100'))]])
    assert.throws(() => stageFeed(grant,files,now));
  assert.throws(() => stageFeed(grant,[first,feed(3,b)],now),MissingInterval);
});

test('a withdrawal and relist preserve source chronology, replay does not add variants', () => {
  const files = [feed(1,a+b),feed(2,drop+b),feed(3,a+b.replace('100.00','109.99'))];
  const result = stageFeed(grant,files,now), s = result.summary;
  assert.deepEqual([s.loaded,s.initial,s.variants,s.items,s.netVariants,s.changed,s.unchanged,s.withdrawn,s.relisted],
    [6,2,2,2,0,1,1,1,1]);
  assert.equal(result.entries.get('v1|456|9').cents,10999);
  assert.deepEqual(stageFeed(grant,files,now).entries,result.entries);
});
