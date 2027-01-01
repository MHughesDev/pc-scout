import { checkRetail, retailProfiles, retailStatus } from '@pc-scout/providers';

async function main() {
  const args = process.argv.slice(2);
  const id = args.find(a => a.startsWith('--provider='))?.slice(11);
  const term = args.find(a => a.startsWith('--q='))?.slice(4) ?? 'DDR5';
  const probe = args.includes('--probe');
  const file = args.includes('--stdin');
  const preview = args.includes('--offers');
  if ((preview && !file) || (probe && file) || ((probe || file) && !id) || (id !== undefined && !retailProfiles.some(p => p.id === id))
    || args.some(a => !/^(?:--provider=.+|--q=.*|--probe|--stdin|--offers)$/.test(a)) || term.length > 160
    || new Set(args.map(a => a.split('=')[0])).size !== args.length) {
    throw new Error('Invalid retail options');
  }
  if (!id || (!probe && !file)) {
    for (const p of retailProfiles) if (!id || p.id === id) console.log(JSON.stringify(retailStatus(p.id)));
    return;
  }
  let input = '';
  if (file) {
    process.stdin.setEncoding('utf8');
    let size = 0;
    for await (const chunk of process.stdin) {
      size += Buffer.byteLength(chunk);
      if (size > 8 * 1024 * 1024) throw new Error('Too large');
      input += chunk;
    }
  }
  const report = await checkRetail(id, file ? { source: 'file', input, preview } : { source: 'probe' }, term);
  console.log(JSON.stringify(report));
  if (report.outcome !== 'normalized') process.exitCode = 1;
}

await main().catch(() => {
  console.error('Provide one known --provider=<id> with --probe or --stdin (up to 8 MiB). Optional --q=<term>. Use --offers only with --stdin.');
  process.exitCode = 2;
});
