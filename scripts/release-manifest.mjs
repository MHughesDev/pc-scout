// Local review of this checkout only. No grant, token or inventory path is read.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, opendirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = 'apps/server/src/market/data/';
const revision = '9da85f23a3f9847f5141842992456ae1d9aedae0';
const source = {
  publisher: 'Pricify (pricify.ai)', revision, license: 'CC-BY-4.0',
  origin: 'https://github.com/pricify-ai/pc-hardware-prices/tree/' + revision,
  terms: 'https://creativecommons.org/licenses/by/4.0/', attribution: 'README.md',
  changes: 'PC Scout weekly US compact price files and selected context, 2026-W41 through W52',
};
const digest = data => createHash('sha256').update(data).digest('hex');
function requireValid(ok) {
  if (!ok) throw Error('Private review failed');
}

function git(dir, args) {
  return execFileSync('git', args, {
    cwd: dir, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  });
}

function policy() {
  const bytes = readFileSync(new URL('release-pricify.json', import.meta.url));
  requireValid(digest(bytes) === '82e2d9c5c63922272d2fdf808f4b49d896c1fc8985b1984feeaab8cc17d91c95');
  const pins = JSON.parse(bytes.toString('utf8'));
  const names = [source.attribution];
  for (const prefix of ['', 'context/']) {
    for (let week = 41; week <= 52; week++) names.push(prefix + '2026-W' + week + '.json');
  }
  requireValid(Object.keys(pins).length === names.length);
  return new Map(names.map(name => {
    requireValid(/^[a-f0-9]{64}$/.test(pins[name]));
    return [base + name, { name, sha256: pins[name], license: source.license,
      edition: revision, localPreview: true, attribution: source.attribution }];
  }));
}

// Every permission applies to one edition and content digest. A retrieval or
// comparison grant confers no permission to include a file here.
export function classify(path, entry, now) {
  if (/(^|\/)(?:\.env(?:\.|$)|\.pc-scout(?:-cache)?(?:\/|$)|credentials?|secrets?|tokens?|private(?:\/|$))|\.(?:sqlite3?|db)(?:$|[-.])|\.(?:pem|key|p12)$/i.test(path))
    return ['private', 'private_installation'];
  if (/(^|\/)(?:logs?|archives?|exports?|backups?|tmp|temp|coverage|dist|\.cache)(?:\/|$)|\.(?:map|log|tmp|bak|tar|zip|gz|tgz|xz|zst|csv|jsonl)$/i.test(path))
    return ['excluded', 'generated_or_archive'];
  if (!entry) return ['unknown', 'outside_allowlist'];
  if (!Number.isSafeInteger(now) || now < 0) return ['excluded', 'invalid_clock'];
  if (entry.localPreview !== true || entry.edition !== revision) return ['excluded', 'restricted_edition'];
  if (entry.expires !== undefined && (!Number.isSafeInteger(entry.expires) || entry.expires <= now))
    return ['excluded', 'expired_permission'];
  if (entry.license !== source.license) return ['unknown', 'unknown_license'];
  if (entry.attribution !== source.attribution) return ['excluded', 'missing_attribution'];
  if (path !== base + entry.name || !/^(?:README\.md|(?:context\/)?2026-W(?:4[1-9]|5[0-2])\.json)$/.test(entry.name) ||
      !/^[a-f0-9]{64}$/.test(entry.sha256))
    return ['excluded', 'unverified_file'];
  return ['permitted', 'reviewed_local_preview'];
}

function readCandidate(dir, name, blob, expected) {
  const file = join(dir, name);
  const stat = lstatSync(file);
  requireValid(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 1024 * 1024 &&
    realpathSync.native(file) === file && /^[a-f0-9]{40,64}$/.test(blob));
  const bytes = readFileSync(file);
  requireValid(digest(bytes) === expected && bytes.equals(git(dir, ['cat-file', 'blob', blob])));
  return bytes;
}

function localEntries(dir, tracked, record) {
  let remaining = 100_000;
  function walk(prefix, depth) {
    requireValid(depth <= 24);
    const handle = opendirSync(join(dir, prefix));
    try {
      for (let item; (item = handle.readSync());) {
        requireValid(--remaining >= 0);
        if (item.name === '.git' || item.name === 'node_modules') continue;
        const name = prefix + item.name;
        if (item.isDirectory()) {
          if (['.pc-scout', '.pc-scout-cache', 'private'].includes(item.name)) {
            record('private', 'private_directory');
          } else walk(name + '/', depth + 1);
        } else if (!tracked.has(name)) {
          const [state, reason] = classify(name);
          if (!item.isFile()) record('excluded', 'link_or_special');
          else if (state === 'unknown') record('excluded', 'untracked');
          else record(state, reason);
        }
      }
    } finally { handle.closeSync(); }
  }
  walk('', 0);
}

export function inventory(directory = root, env = process.env) {
  const dir = realpathSync.native(directory);
  const head = git(dir, ['rev-parse', '--verify', 'HEAD']).toString().trim();
  requireValid(/^[a-f0-9]{40,64}$/.test(head));
  const entries = git(dir, ['ls-tree', '-rz', '--full-tree', head]).toString().split('\0').filter(Boolean);
  const reviewed = policy();
  const tracked = new Set(), files = [];
  const totals = { permitted: 0, private: 0, unknown: 0, excluded: 0 };
  const reasons = {};
  const record = (state, reason) => {
    totals[state]++;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  };
  const now = Date.now();
  for (const line of entries) {
    const tab = line.indexOf('\t');
    requireValid(tab > 0);
    const [mode, kind, blob] = line.slice(0, tab).split(' ');
    const name = line.slice(tab + 1);
    requireValid(!tracked.has(name));
    tracked.add(name);
    if (kind !== 'blob' || mode === '120000') { record('excluded', 'link_or_special'); continue; }
    const entry = reviewed.get(name);
    const [state, reason] = classify(name, entry, now);
    record(state, reason);
    if (state === 'permitted') {
      requireValid(mode === '100644');
      const data = readCandidate(dir, name, blob, entry.sha256);
      files.push({ name: entry.name, sha256: entry.sha256, bytes: data.length });
    }
  }
  requireValid(files.length === reviewed.size && files.some(file => file.name === source.attribution));
  localEntries(dir, tracked, record);
  const paths = ['PC_SCOUT_DB', 'PC_SCOUT_ARCHIVE_DIR', 'PC_SCOUT_ARCHIVE_WITNESS',
    'PC_SCOUT_BACKUP_DIR', 'PC_SCOUT_MARKET_DIR', 'PC_SCOUT_RETENTION_REPORT'];
  return { format: 1, revision: head, scope: 'private offline preview', distribution: 'hold',
    inventory: { tracked: tracked.size, configuredPrivatePaths: paths.filter(key => !!env[key]).length,
      totals, reasons }, source, files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireValid(process.argv.length === 2);
    console.log(JSON.stringify(inventory(), null, 2));
  } catch {
    console.error('Private review failed. Check the checkout, pinned files and required attribution.');
    process.exitCode = 2;
  }
}
