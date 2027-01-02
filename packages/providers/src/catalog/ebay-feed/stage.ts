import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { instant, permission, type FeedApproval } from './permission.js';

export type FeedFile = {
  kind: 'base' | 'delta'; marketplace: 'EBAY_US'; category: string;
  after: string | null; through: string; published: string; rows: number;
  sha256: string; bytes: Uint8Array;
};
const header = 'operation\titem_id\tvariation_id\tprice_usd\tmpn';
const maximum = 8 * 1024 * 1024;
const identifier = /^[1-9]\d{0,19}$/;
const variationId = /^(?:0|[1-9]\d{0,19})$/;
type Price = { item:string; variation:string; cents:number; mpn:string; through:string };

function decode(file: FeedFile) {
  if (!(file.bytes instanceof Uint8Array) || file.bytes.byteLength > maximum ||
      !Number.isSafeInteger(file.rows) || file.rows < 0 || file.rows > 50_000 ||
      createHash('sha256').update(file.bytes).digest('hex') !== file.sha256)
    throw new Error('Feed size or digest mismatch');
  const raw = gunzipSync(file.bytes, { maxOutputLength:maximum });
  const lines = new TextDecoder('utf8',{ fatal:true }).decode(raw).split(/\r?\n/,file.rows+3);
  if (lines.shift() !== header || lines.pop() !== '' || lines.length !== file.rows)
    throw new Error('Incomplete feed');
  return { lines, length:raw.length };
}

export class MissingInterval extends Error {
  constructor(readonly expected: string | null, readonly received: string | null) {
    super('Missing or out-of-order feed interval');
  }
}

/** Replay a bounded, normalized offline series in order. No state escapes
 * until every edition has passed validation. A retry starts from the base. */
export function stageFeed(grant: FeedApproval, files: Iterable<FeedFile>, now = Date.now()) {
  permission(grant, now);
  const started = performance.now();
  const entries = new Map<string,Price>();
  const removed = new Set<string>();
  const editions: { through:string; published:string; sha256:string; rows:number }[] = [];
  let through: string | null = null, published = 0, compressed = 0, expanded = 0, loaded = 0;
  let added = 0, changed = 0, unchanged = 0, withdrawn = 0, relisted = 0, initial = 0, initialItems = 0;
  for (const file of files) {
    if (editions.length >= 169 || file.marketplace !== grant.marketplace || file.category !== grant.category ||
        file.kind !== (through ? 'delta' : 'base') || (!through && file.rows === 0))
      throw new Error('Missing base or invalid category edition');
    const end = instant(file.through), at = instant(file.published);
    if (file.after !== null) instant(file.after);
    if (file.after !== through || (through !== null && end <= instant(through)))
      throw new MissingInterval(through,file.after);
    if (end < instant(grant.from) || end > at || at > now || at < published) throw new Error('Invalid feed clocks');
    const {lines, length} = decode(file);
    compressed += file.bytes.byteLength;
    expanded += length;
    loaded += lines.length;
    if (expanded > 8 * maximum || compressed > 8 * maximum || loaded > 250_000)
      throw new Error('Feed rehearsal limit');
    const seen = new Set<string>();
    for (const line of lines) {
      const [operation, item, variation, price, mpn, extra] = line.split('\t',6);
      if (extra !== undefined || !item || !identifier.test(item) || !variation || !variationId.test(variation))
        throw new Error('Invalid feed identity');
      const key = 'v1|' + item + '|' + variation;
      if (seen.has(key)) throw new Error('Duplicate item variation');
      seen.add(key);
      if (operation === 'withdraw') {
        if (!through || price !== '' || mpn !== '' || !entries.delete(key)) throw new Error('Invalid withdrawal');
        removed.add(key);
        withdrawn++;
        continue;
      }
      if (operation !== 'upsert' || !price || !/^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(price) ||
          price === '0.00' || mpn === undefined || !/^[a-zA-Z0-9_.+/-]{0,80}$/.test(mpn))
        throw new Error('Expected an unconditional fixed USD quote');
      const cents = Number(price.replace('.',''));
      const prior = entries.get(key);
      if (!prior) {
        if (removed.delete(key)) relisted++;
        else added++;
      } else if (prior.cents !== cents || prior.mpn !== mpn) changed++;
      else unchanged++;
      entries.set(key,{item,variation,cents,mpn,through:file.through});
    }
    if (!through) {
      initial = entries.size;
      initialItems = new Set([...entries.values()].map(r => r.item)).size;
    }
    through = file.through;
    published = at;
    editions.push({ through, published:file.published, sha256:file.sha256, rows:file.rows });
  }
  if (!through) throw new Error('Missing base');
  const items = new Set([...entries.values()].map(r => r.item)).size;
  return { entries, editions, summary:{ category:grant.category, marketplace:grant.marketplace,
    through, loaded, initial, variants:entries.size, items, initialItems, netItems:items - initialItems,
    netVariants:entries.size - initial, added, changed, unchanged, withdrawn, relisted, compressed, expanded,
    replayMs:performance.now() - started } };
}
