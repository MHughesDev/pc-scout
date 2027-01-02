import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { publicationRequest } from '@pc-scout/providers/wire-budget';

export const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
export const license = {
  id: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/',
  bytes: 18656, digest: '4014722237c90b6f8effc35b6e04a47815c03ef14ee24683d6c1dfd0b9b644d0',
  changes: 'Selected summary tables, removed links and withheld unclear labels, trimmed cells and represented blanks as null.',
} as const;

// A new upstream revision requires a new rights, schema and privacy review.
// Only the project LICENSE and README.md are eligible, never individual reports.
export const pins = {
  linux: {
    repo: 'linuxhw/DMI', credit: 'Linux Hardware Project and contributors',
    revision: '57b21bc6fdd863380e99c228c22aafcd1509528c', reviewedAt: '2027-01-02T02:40:18.407Z',
    lastModified: '2025-01-06T13:25:30Z', bytes: 105607,
    digest: '86018d1f90b9babe70f8d32fca4d79f92a03ad1afac1cdbcfd630415af636673',
  },
  bsd: {
    repo: 'bsdhw/DMI', credit: 'BSD Hardware Project and contributors',
    revision: '4b999a3c33eb3348af14bcd29298e58d126a3588', reviewedAt: '2027-01-02T02:40:21.397Z',
    lastModified: '2025-01-06T14:54:24Z', bytes: 103101,
    digest: '0e2c9d7350702bf884ca88a9243378deb68c3c99b9415fc40e39a8a06e99c0c2',
  },
  lscpu: {
    repo: 'linuxhw/LsCPU', credit: 'Linux Hardware Project and contributors',
    revision: 'b0dfbec10bf5d0a92dbd6bb79860f374a50dc83d', reviewedAt: '2027-01-02T02:40:24.228Z',
    lastModified: '2022-03-21T13:42:50Z', bytes: 344486,
    digest: '9ecc44443f193b6d5b2698e6c7af274b3ee725f1fe64d2f2c8d33ba1155b6242',
  },
} as const;
export type Project = keyof typeof pins;
export const projects = Object.keys(pins) as Project[];

export async function checkedText(res: Response, pin: { bytes: number; digest: string }, signal: AbortSignal) {
  const reader = res.body?.getReader();
  if (!reader) throw Error('Missing summary');
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const headers = res.headers;
    if (res.status !== 200 || res.redirected || headers.has('content-range') ||
        headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after') ||
        !/^application\/vnd\.github\.raw\+json(?:;|$)/i.test(headers.get('content-type') ?? '')) {
      throw Error('GitHub response refused. Check status and rate limits before retrying');
    }
    const bytes = Buffer.alloc(pin.bytes);
    let written = 0;
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      if (chunk.value.length > pin.bytes - written) throw Error('Oversized summary');
      bytes.set(chunk.value, written);
      written += chunk.value.length;
    }
    if (written !== pin.bytes || sha(bytes) !== pin.digest) throw Error('Unreviewed or incomplete publication');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

/** One explicit, serial reproduction pass. There is no retry loop or page discovery. */
export async function fetchPinned(request = fetch) {
  const summaries = {} as Record<Project, string>;
  let attempts = 0;
  for (const project of projects) {
    const pin = pins[project];
    for (const file of ['LICENSE', 'README.md']) {
      if (attempts++) await delay(1100);
      const url = 'https://api.github.com/repos/' + pin.repo + '/contents/' + file + '?ref=' + pin.revision;
      const signal = AbortSignal.timeout(20_000);
      const res = await publicationRequest('dmi', url, {
        headers: { accept: 'application/vnd.github.raw+json', 'user-agent': 'PC-Scout-PC174-reference-import' },
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
      }, request);
      const text = await checkedText(res, file === 'LICENSE' ? license : pin, signal);
      if (file === 'README.md') summaries[project] = text;
    }
  }
  return summaries;
}
