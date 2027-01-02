import { credit } from './release.js';
import { searchEdition } from './routes.js';
import { openEdition, refresh } from './store.js';

async function main(args: string[]) {
  const folder = process.env.PC_SCOUT_GPU_CLOUD_DIR;
  if (args.length === 1 && args[0] === '--refresh') {
    if (!folder) throw Error('Missing archive');
    return { credit, ...await refresh(folder) };
  }
  const query: Record<string, string> = Object.create(null);
  for (const arg of args) {
    const pair = /^--([a-z]+)=(.*)$/.exec(arg);
    if (!pair || Object.hasOwn(query, pair[1]!)) throw Error('Invalid flag');
    query[pair[1]!] = pair[2]!;
  }
  return searchEdition(openEdition(folder))(query);
}

process.umask(0o077);
main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(() => {
  console.error('GPU command refused. Check the query, archive, policy and release metadata.');
  process.exitCode = 2;
});
