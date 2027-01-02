import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { fetchPinned, type Project } from './intake.js';
import { edition, type Group } from './tables.js';
import { readEdition, searchEdition, stage } from './snapshot.js';

async function run() {
  const { values } = parseArgs({ options: {
    'fetch-pinned': { type: 'string' }, q: { type: 'string' }, source: { type: 'string' },
    group: { type: 'string' }, limit: { type: 'string' }, offset: { type: 'string' }, file: { type: 'string' },
  } });
  const output = values['fetch-pinned'];
  if (output !== undefined) {
    if (Object.keys(values).length !== 1 || !isAbsolute(output)) throw Error('Expected one staging path');
    const tables = edition(await fetchPinned());
    const first = stage(tables, output);
    return { ...first, replayAdded: stage(tables, output).added };
  }
  const search = searchEdition(readEdition(values.file));
  return search({
    q: values.q, source: values.source as Project, group: values.group as Group,
    offset: Number(values.offset ?? 0), limit: Number(values.limit ?? 20),
  });
}

try { console.log(JSON.stringify(await run())); }
catch {
  console.error('Hardware summary check failed. Verify arguments, edition, publisher quota and permissions.');
  process.exitCode = 2;
}
