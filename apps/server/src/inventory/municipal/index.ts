import { openSync, constants, closeSync, fstatSync, readSync } from 'node:fs';
import { prepareSecondary } from '../secondary.js';

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new RangeError(field);
}

type Input = Record<string, unknown>;
function record(input: unknown): input is Input {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}

/** Local licensed snapshot only. Reject directories, symlinks and growing/truncated inputs. */
export function readMunicipal(path: string, now = Date.now()) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const start = fstatSync(fd);
    check(start.isFile() && start.size > 0 && start.size <= 5 * 1024 * 1024, 'file');
    const bytes = Buffer.alloc(start.size);
    let pos = 0;
    while (pos < bytes.length) {
      const count = readSync(fd, bytes, pos, bytes.length - pos);
      check(count, 'incomplete');
      pos += count;
    }
    const end = fstatSync(fd);
    check(start.size === end.size && start.ctimeMs === end.ctimeMs && start.mtimeMs === end.mtimeMs, 'changed');
    return prepareMunicipal(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes)), now);
  } finally { closeSync(fd); }
}

export function prepareMunicipal(input: unknown, now = Date.now()) {
  check(record(input) && Number.isSafeInteger(now) && now >= 0, 'input');
  const { source, offers, region } = input;
  check(source === 'govdeals' || source === 'publicsurplus' || source === 'municibid', 'venue');
  check(Array.isArray(offers) && offers.length > 0 && offers.length <= 5000, 'offers');
  for (const row of offers) {
    check(record(row) && row.format === 'auction' && row.priceBasis === 'lot' && row.sellerType === 'government', 'scope');
    check(row.country === region && row.currency === (region === 'US' ? 'USD' : 'CAD'), 'market');
    check(typeof row.url === 'string', 'link');
    const link = new URL(row.url);
    check(!link.hash && (!link.search || (source === 'publicsurplus' && /^\?auc=\d{1,24}$/.test(link.search))), 'link');
  }
  const result = prepareSecondary(input, undefined, now);
  check(result.accepted === offers.length && !Object.keys(result.rejected).length, 'incomplete or duplicate batch');
  return { ...result, source };
}
