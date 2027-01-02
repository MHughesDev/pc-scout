import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { pins, projects, sha, license, type Project } from './intake.js';
import { groups, metrics, type Group, type edition } from './tables.js';

type Tables = ReturnType<typeof edition>;
const digest = '012b938c4494524482118a837bb4e439ed6aa861a056339cd6c14fb76e3d0b9c';
const bundle = new URL('./summary.json.br', import.meta.url);

export function readEdition(file: URL | string = bundle): Tables {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 300_000) throw Error('Invalid summary file');
  const json = brotliDecompressSync(readFileSync(file), { maxOutputLength: 1_000_000 });
  if (sha(json) !== digest) throw Error('Unreviewed summary edition');
  return JSON.parse(json.toString('utf8'));
}

/** Only the exact reviewed edition is admissible. Never replace a different file. */
export function stage(tables: Tables, output: string) {
  const json = Buffer.from(JSON.stringify(tables));
  if (sha(json) !== digest) throw Error('Summary differs from reviewed edition');
  let added = 0;
  if (!lstatSync(output, { throwIfNoEntry: false })) {
    const temp = output + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, brotliCompressSync(json), { mode: 0o600, flag: 'wx' });
    try {
      const verified = readEdition(temp);
      linkSync(temp, output);
      added = metrics(verified).retained;
    } finally { unlinkSync(temp); }
  }
  return { ...metrics(readEdition(output)), added, digest };
}

export type Query = { q?: string; source?: Project; group?: Group; offset?: number; limit?: number };
const fold = (text: string) => text.normalize('NFKC').toLowerCase();
export function searchEdition(tables = readEdition()) {
  const totals = metrics(tables);
  const index = tables.flatMap(t => t.rows.map(item => ({
    item, text: fold([item.maker, item.model, ...Object.values(item.fields)].join(' ')),
  })));
  const sources = projects.map(source => {
    const pin = pins[source];
    return { source, ...pin, url: 'https://github.com/' + pin.repo + '/blob/' + pin.revision + '/README.md' };
  });
  return ({ source, q = '', group, offset = 0, limit = 20 }: Query) => {
    if ((source !== undefined && !projects.includes(source)) || (group !== undefined && !groups.includes(group)) ||
        typeof q !== 'string' || q.length > 100 ||
        !Number.isInteger(offset) || offset < 0 || offset > 10_000 ||
        !Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('Invalid summary query');
    const terms = fold(q).split(/\s+/).filter(Boolean);
    const items = [];
    let total = 0;
    for (const { item, text } of index) {
      if ((source && source !== item.source) || (group && group !== item.group) ||
          !terms.every(term => text.includes(term))) continue;
      if (total++ >= offset && items.length < limit) items.push(item);
    }
    return {
      scope: 'Historical project summary rows. Counts may overlap. No availability, compatibility or rated core counts.',
      license, sources, digest, ...totals, total, offset, limit, items,
    };
  };
}
