import { pins, projects, type Project } from './intake.js';

export const groups = ['cpu', 'memory', 'battery'] as const;
export type Group = typeof groups[number];
export type Summary = {
  source: Project; group: Group; row: number; maker: string | null; model: string;
  fields: Record<string, string | null>;
};
type Table = { source: Project; group: Group; input: number; excluded: number; duplicates: number; rows: Summary[] };
const tables = {
  cpu: ['MFG', 'Name', 'GHz', 'Count', 'Report'],
  memory: ['MFG', 'Name', 'Size', 'Type', 'MT/s', 'Count', 'Report'],
  battery: ['MFG', 'Name', 'Wh', 'Type', 'Count', 'Probe'],
  lscpu: ['MFG', 'Model', 'BogoMIPS', 'Cores', 'L1d', 'L1i', 'L2', 'L3', 'Max MHz', 'Virt'],
};
const decimal = /^\d+(?:\.\d+)?$/;
const cache = /^\d+(?:\.\d+)?[KM]$/;
const formats: Record<string, RegExp> = {
  GHz: decimal, Count: /^[1-9]\d*$/, Size: /^\d+ [MG]B$/, Type: /^(?:DDR[2-5]|Li-ion|Li-poly)$/,
  'MT/s': /^\d+$/, Wh: decimal, BogoMIPS: decimal, Cores: /^\d+$/, L1d: cache, L1i: cache,
  L2: cache, L3: cache, 'Max MHz': decimal, Virt: /^(?:AMD-V|VT-x)$/,
};

function cells(line: string) {
  if (line.length > 1024 || !line.startsWith('|') || !line.endsWith('|')) throw Error('Invalid table row');
  return line.slice(1, -1).split('|').map(value => value.trim());
}

function parseTable(source: Project, group: Group, lines: string[]): Table {
  const lscpu = source === 'lscpu';
  const header = tables[lscpu ? source : group];
  const separators = cells(lines[1] ?? '');
  if (cells(lines[0] ?? '').join('|') !== header.join('|') || separators.length !== header.length ||
      !separators.every(v => /^---+$/.test(v))) throw Error('Unexpected hardware summary schema');
  const seen = new Set<string>();
  const output: Table = { source, group, input: lines.length - 2, excluded: 0, duplicates: 0, rows: [] };
  for (const [i, line] of lines.slice(2).entries()) {
    const row = cells(line);
    if (row.length !== header.length) throw Error('Changed summary columns');
    // Discard the entire link field without unwrapping or following it.
    if (!lscpu) row.pop();
    const [maker, model] = row;
    const fields: Summary['fields'] = {};
    for (let j = 2; j < row.length; j++) {
      const name = header[j]!, value = row[j]!;
      if ((!value && name === 'Count') || (value && !formats[name]?.test(value))) {
        throw Error('Invalid summary field ' + name);
      }
      fields[name] = value || null;
    }
    if (!model || row.slice(0, 2).some(v => !/^[\w #,.+()/-]{0,80}$/.test(v) ||
        /\d{10,}|\b[a-f0-9]{10,}\b|\bserial\b|\/\//i.test(v))) {
      output.excluded++;
      continue;
    }
    const key = JSON.stringify(row);
    if (seen.has(key)) {
      output.duplicates++;
      continue;
    }
    seen.add(key);
    output.rows.push({ source, group, row: i + 1, maker: maker || null, model, fields });
  }
  return output;
}

export function parseProject(source: Project, text: string): Table[] {
  if (text.length > 400_000 || text.includes('\r')) throw Error('Unexpected publication layout');
  const blocks = text.split(/\n\n+/).filter(block => block.includes('|'));
  const expected: readonly Group[] = source === 'lscpu' ? ['cpu'] : groups;
  if (blocks.length !== expected.length) throw Error('Unexpected number of summary tables');
  return expected.map((group, i) => parseTable(source, group, blocks[i]!.trimEnd().split('\n')));
}

export function edition(input: Record<Project, string>) {
  return projects.flatMap(source => {
    const tables = parseProject(source, input[source]);
    if (tables.some(t => t.input !== (source === 'lscpu' ? 2711 : 250) || !t.rows.length)) {
      throw Error('Incomplete summary edition for ' + pins[source].repo);
    }
    return tables;
  });
}

export function metrics(tables: Table[]) {
  const labels = new Map<string, Set<Project>>();
  const coverage = tables.map(({ source, group, input, excluded, duplicates, rows }) => {
    const missing: Record<string, number> = {};
    for (const row of rows) {
      for (const [key, value] of Object.entries({ MFG: row.maker, ...row.fields })) {
        if (value === null) missing[key] = (missing[key] ?? 0) + 1;
      }
      if (!row.maker) continue;
      const id = JSON.stringify([group, row.maker.toLowerCase(), row.model.toLowerCase()]);
      if (!labels.has(id)) labels.set(id, new Set());
      labels.get(id)!.add(source);
    }
    return { source, group, input, excluded, duplicates, retained: rows.length, missing };
  });
  return {
    coverage, retained: coverage.reduce((total, t) => total + t.retained, 0),
    labelsInMultipleProjects: [...labels.values()].filter(matches => matches.size > 1).length,
  };
}
