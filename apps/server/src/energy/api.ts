// Only these publisher paths are eligible. A metadata response cannot supply
// URLs, change the request scope or substitute a differently licensed table.
import { setTimeout as sleep } from 'node:timers/promises';
import { publicationRequest } from '@pc-scout/providers/wire-budget';
import { cachedResponse, retryAfterMs } from '@pc-scout/providers/response-policy';
import { boundedText, retailAllowed } from '../../../../packages/providers/src/runtime/retail-policy.js';
import { DEFAULT_UA } from '../../../../packages/providers/src/runtime/robots.js';
import { check, datasets, digest, endpoint, ids, license, publisher, validate, type Dataset } from './snapshot.js';

const origin = 'https://data.energystar.gov';
const metadata = (id: Dataset) => origin + '/api/views/' + id;
const count = (id: Dataset) => origin + '/resource/' + id + '.json?$select=count(*)%20as%20total';
type Table = ReturnType<typeof validate>;
export type RequestResult = {
  table: Dataset | null; kind: 'policy' | 'metadata' | 'count' | 'data'; status: number | null; bytes: number;
};

export function fieldsFor(id: Dataset, text: string): Table['fields'] {
  const view = JSON.parse(text);
  const terms = view.metadata?.custom_fields?.['Common Core'];
  check(view.id === id && view.name === 'ENERGY STAR Certified ' + datasets[id] &&
    view.provenance === 'official' && view.category === 'Active Specifications' &&
    view.publicationStage === 'published' && terms?.License === license && terms.Publisher === publisher &&
    Array.isArray(view.columns) && view.columns.length > 0 && view.columns.length <= 256, 'metadata');
  return view.columns.map((c: Record<string, string>) => ({ key: c.fieldName, label: c.name, type: c.dataTypeName }));
}

// The shared policy parser refuses delay directives that an arbitrary client
// cannot coordinate. Here one daily lease covers all tables, in strict series.
// Enforce the largest declared delay across all groups, even unrelated ones.
function policyDelay(text: string) {
  let seconds = 1;
  const rules = text.replace(/^[ \t]*crawl-delay[ \t]*:([^\r\n]*)/gim, (_, value: string) => {
    const delay = value.split('#')[0]!.trim();
    check(/^\d+(?:\.\d+)?$/.test(delay) && Number(delay) <= 8, 'publisher delay');
    seconds = Math.max(seconds, Number(delay));
    return 'Crawl-delay: 0';
  });
  for (const id of ids) {
    for (const path of [metadata(id), count(id), endpoint(id)]) check(retailAllowed(rules, new URL(path)), 'publisher policy');
  }
  return Math.ceil(seconds * 1000);
}

type Options = {
  request?: typeof fetch; now?: () => number; wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  signal?: AbortSignal; guard: () => void; pause: (until: number) => void; requests: RequestResult[];
};

export async function downloadEnergy(options: Options) {
  const { request = fetch, now = Date.now, wait = (ms, signal) => sleep(ms, undefined, { signal }) } = options;
  const timer = AbortSignal.timeout(240_000);
  const deadline = options.signal ? AbortSignal.any([timer, options.signal]) : timer;
  let delay = 1000;
  async function read(table: Dataset | null, kind: RequestResult['kind'], url: string, limit: number) {
    if (kind !== 'policy') await wait(delay, deadline);
    deadline.throwIfAborted();
    options.guard();
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(30_000)]);
    const record: RequestResult = { table, kind, status: null, bytes: 0 };
    const res = await publicationRequest('energy-star', url, {
      signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'User-Agent': DEFAULT_UA, Accept: kind === 'policy' ? 'text/plain' : 'application/json' },
    }, (target, init) => {
      options.requests.push(record);
      return request(target, init);
    }, now);
    const headers = res.headers;
    record.status = res.status;
    try {
      signal.throwIfAborted();
      const at = now();
      const exhausted = headers.get('x-ratelimit-remaining') === '0' || res.status === 429;
      const reset = headers.get('x-ratelimit-reset');
      const retry = Math.max(retryAfterMs(headers.get('retry-after'), at) ?? 0,
        exhausted ? Math.max(60_000, /^\d+$/.test(reset ?? '') ? Number(reset) * 1000 - at : 0) : 0);
      if (retry) options.pause(Math.min(8_640_000_000_000_000, at + Math.ceil(retry)));
      check(!retry && res.status === 200 && !res.redirected && (!res.url || res.url === url), 'publisher refusal');
      const type = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      check(type === (kind === 'policy' ? 'text/plain' : 'application/json'), 'content type');
      const dated = Date.parse(headers.get('date') ?? '');
      check(dated <= at + 60_000 && dated >= at - 24 * 3600_000 && !cachedResponse(headers), 'stale response');
      if (kind === 'data' || kind === 'count') {
        check(headers.get('x-soda2-data-out-of-date') === 'false', 'stale table');
      }
      const text = await boundedText(res, limit, signal);
      record.bytes = Buffer.byteLength(text);
      return { text, headers, dated };
    } catch (error) {
      void res.body?.cancel().catch(() => {});
      throw error;
    }
  }

  delay = policyDelay((await read(null, 'policy', origin + '/robots.txt', 512 * 1024)).text);
  const tables: Table[] = [];
  for (const id of ids) {
    const meta = await read(id, 'metadata', metadata(id), 1_000_000);
    const fields = fieldsFor(id, meta.text);
    const size = await read(id, 'count', count(id), 1024);
    const result = JSON.parse(size.text);
    check(Array.isArray(result) && result.length === 1 && typeof result[0]?.total === 'string' &&
      /^[1-9]\d{0,3}$/.test(result[0].total), 'row count');
    const data = await read(id, 'data', endpoint(id), 7_500_000);
    const updated = Date.parse(data.headers.get('last-modified') ?? '');
    check(updated === Date.parse(size.headers.get('last-modified') ?? '') && updated <= size.dated, 'changed during read');
    const source = { id, name: datasets[id], source: endpoint(id), license, publisher,
      updated: new Date(updated).toISOString(), responseDate: new Date(data.dated).toISOString(),
      collected: new Date(now()).toISOString(), dataSha256: digest(Buffer.from(data.text)),
      metadataSha256: digest(Buffer.from(meta.text)) };
    const table = validate(id, { source, fields, rows: JSON.parse(data.text) });
    check(table.rows.length === Number(result[0].total), 'truncated table');
    tables.push(table);
  }
  deadline.throwIfAborted();
  options.guard();
  return tables;
}
