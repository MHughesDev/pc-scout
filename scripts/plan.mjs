// Read the Markdown directly. No GitHub state, operator data or network access.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const chapters = ['OPERATIONS', 'SOURCES', 'CATALOG', 'MEASUREMENT', 'AGGREGATION', 'DISTRIBUTION'];
const gates = {
  offline: 'Use offline evidence and disposable local tests.',
  public: 'Review current rights, robots policy, quotas and attribution before a permitted public read.',
  file: 'Final acceptance needs an eligible supplied file. Keep private inputs out of Git.',
  grant: 'Live acceptance needs approved scope, retention rights, credentials when required and free quota.',
  host: 'The trial needs a separately authorized private host, an operating window and resource limits.',
};

export function readChapters() {
  return Object.fromEntries(chapters.map(name => {
    const path = 'docs/plan/' + name + '.md';
    return [path, readFileSync(new URL('../' + path, import.meta.url), 'utf8')];
  }));
}

export function parsePlan(documents) {
  const byId = new Map();
  for (const [path, source] of Object.entries(documents)) {
    for (const line of source.split(/\r?\n/)) {
      if (!line.startsWith('| PC-')) continue;
      const fields = line.split('|').slice(1, -1).map(s => s.trim());
      const [label, needs, gate, owner, steps, acceptance, evidence] = fields;
      const match = /^PC-([1-9]\d*) · (.+)$/.exec(label);
      if (fields.length !== 7 || fields.includes('') || !match || !Object.hasOwn(gates, gate))
        throw Error(path + ' invalid row ' + label);
      const id = Number(match[1]);
      if (id < 72 || byId.has(id)) throw Error('Invalid or duplicate ' + label);
      if (!/^\d+(?:,\s*\d+)*$/.test(needs)) throw Error('Bad dependencies for ' + label);
      const depends = needs.split(',').map(Number);
      if (new Set(depends).size !== depends.length) throw Error('Repeated dependency for ' + label);
      const parts = steps.split(/(?:^| )(\d+)\. /);
      if (parts.length !== 7 || parts[0] || parts[1] !== '1' || parts[3] !== '2' || parts[5] !== '3')
        throw Error('Expected three ordered commits for ' + label);
      const tasks = [parts[2], parts[4], parts[6]].map(s => s.trim());
      if (tasks.includes('')) throw Error('Blank task for ' + label);
      byId.set(id, { id, title: match[2], path, depends, gate, owner, tasks, acceptance, evidence });
    }
  }
  for (let id = 72; id <= 236; id++) if (!byId.has(id)) throw Error('Missing PC-' + id);
  const done = new Set();
  const stack = new Set();
  function visit(id) {
    if (id < 72 || done.has(id)) return;
    if (!byId.has(id)) throw Error('Unknown dependency PC-' + id);
    if (stack.has(id)) throw Error('Dependency cycle through PC-' + id);
    stack.add(id);
    byId.get(id).depends.forEach(visit);
    stack.delete(id);
    done.add(id);
  }
  for (const id of byId.keys()) visit(id);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function stageRows(rows, stage) {
  const bounds = [171, 175, 186, 196, 204, 209, 214, 219, 224, 230, 236];
  if (!Number.isInteger(stage) || stage < 1 || stage >= bounds.length) throw Error('Unknown stage');
  return rows.filter(row => row.id > bounds[stage - 1] && row.id <= bounds[stage]);
}

// The four original chapters retain their historical opening assignments.
export function firstWave(rows) {
  return rows.filter(r => r.id <= 171 && r.gate === 'offline' && r.depends.every(n => n < 72));
}

export function brief(r) {
  const key = 'PC-' + r.id;
  return [
    'Work on MHughesDev/pc-scout, Main. Own only ' + key + ' · ' + r.title + '.',
    'Read MASTER_BUILD_PLAN.md and ' + r.path + ' including its path conventions.',
    'Verify prerequisites ' + r.depends.map(n => 'PC-' + String(n).padStart(2, '0')).join(', ') + '.',
    'Check current Main, active branches, open and draft PRs, and prior merges. If clear, claim codex/pc-' + r.id + '-claim immediately. Stop on a competing claim.',
    'Stay within the following scope and coordinate any shared integration before editing.',
    r.owner,
    gates[r.gate] + ' No paid use, purchases, bids, access bypasses or deployments.',
    ...(r.id >= 205 ? ['Use approved offline fixtures. No external posts, account creation or listing submissions.'] : []),
    ...r.tasks.map((task, i) => key + '.' + (i + 1) + ' ' + task),
    'Acceptance tests', r.acceptance,
    'Evidence to report', r.evidence,
    'Include tests and documentation in task commits. Run pnpm verify. Open one PR and merge only after the combined checks pass. Keep any unproven acceptance explicitly open.',
  ].join('\n');
}

function main(args) {
  const rows = parsePlan(readChapters());
  const first = stageRows(rows, 1);
  const [arg] = args;
  if (!args.length) {
    console.log(rows.length + ' milestones, ' + rows.length * 3 + ' tasks, ' + first.length + ' Stage 1 assignments. Counts include previously merged work.');
    for (const gate of Object.keys(gates)) console.log(gate, rows.filter(r => r.gate === gate).length);
  } else if (args.length === 1 && (arg === '--first' || /^--stage=([1-9]|10)$/.test(arg))) {
    const stage = arg === '--first' ? 1 : Number(arg.slice('--stage='.length));
    console.log('Stage ' + stage + ' plan only. Check claims and merges on GitHub.');
    for (const r of stageRows(rows, stage)) console.log('PC-' + r.id, r.title, r.path);
  } else if (args.length === 1 && arg === '--json') {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    const row = rows.find(r => arg === 'PC-' + r.id);
    if (!row || args.length !== 1) throw Error('Usage: node scripts/plan.mjs [--first | --stage=1..10 | --json | PC-172]');
    console.log(brief(row));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
