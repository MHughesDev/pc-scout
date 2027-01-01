import type { ProviderProbe } from '@pc-scout/core';
import { defaultRegistry, providerReadiness, scoutMode } from '@pc-scout/providers';

async function main(): Promise<void> {
  const id = process.argv.find((a) => a.startsWith('--provider='))?.slice('--provider='.length);
  const sources = defaultRegistry.all().filter((p) => id === undefined || p.definition.id === id);
  if (!sources.length) {
    console.error('Unknown provider. Use an id from /api/providers.');
    process.exitCode = 2;
    return;
  }
  const live = scoutMode() === 'live';
  console.log(`PC Scout doctor · ${sources.length} source(s) · ${live ? 'live probes' : 'configuration only, no network probes'}`);
  const counts = new Map<string, number>();
  for (const source of sources) {
    const def = source.definition;
    const ready = providerReadiness(source);
    let probe: ProviderProbe = { ok: false, state: ready === 'ready' ? 'unprobed' : ready };
    if (live && ready === 'ready' && source.probe) {
      try {
        probe = await source.probe(AbortSignal.timeout(8000));
      } catch {
        probe = { ok: false, state: 'failed' };
      }
    }
    const state = probe.ok && (probe.usable ?? 0) > 0 ? 'usable'
      : probe.state === 'usable' ? 'failed' : probe.state ?? 'unprobed';
    counts.set(state, (counts.get(state) ?? 0) + 1);
    const details = state === 'needs_credentials' ? def.credentials?.env.join(', ')
      : state === 'disabled' ? def.disabledReason
      : probe.received !== undefined ? `${probe.usable ?? 0} usable / ${probe.received} adapter rows`
      : state === 'unprobed' ? 'adapter configured' : undefined;
    console.log(`${def.id.padEnd(28)} ${state}${details ? ' · ' + details : ''}`);
  }
  console.log([...counts].map(([state, n]) => `${n} ${state}`).join(' · '));
  if (live && (!counts.get('usable') || counts.has('failed') || counts.has('rejected'))) process.exitCode = 1;
}

await main();
