import { diagnose } from './diagnostics.js';

const args = process.argv.slice(2);
try {
  const report = await diagnose(args);
  if (args.includes('--json')) console.log(JSON.stringify(report));
  else {
    console.log('PC Scout · ' + report.rows.length + (report.targeted ? ' targeted live check' : ' sources · configuration only'));
    for (const row of report.rows) {
      const counts = 'requests' in row && 'sourceRows' in row && 'usable' in row ? [
        row.requests + ' requests', row.sourceRows + ' candidates', row.usable + ' usable',
      ] : [];
      const details = [row.reason, row.missing.length && 'missing ' + row.missing.join(', '), ...counts].filter(Boolean);
      console.log([row.id.padEnd(28) + ' ' + row.state, ...details].join(' · '));
    }
    console.log(Object.entries(report.totals).map(([state, n]) => n + ' ' + state).join(' · '));
  }
  if (report.targeted && !report.totals.usable) process.exitCode = 1;
} catch {
  console.error('Use pnpm sources:check [--json] [--provider=ID] with one known source.');
  process.exitCode = 2;
}
