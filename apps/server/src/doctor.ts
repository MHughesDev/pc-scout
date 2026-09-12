import { defaultRegistry } from '@pc-scout/providers';

/** `pnpm doctor [--provider id]` — probes reachability/credentials for the catalog. */
async function main(): Promise<void> {
  const filterArg = process.argv.find((a) => a.startsWith('--provider='))?.split('=')[1];
  const providers = filterArg ? defaultRegistry.all().filter((p) => p.definition.id === filterArg) : defaultRegistry.all();

  console.log(`PC Scout doctor — ${providers.length} provider(s), mode=${process.env.PC_SCOUT_MODE ?? 'fixtures'}\n`);

  let ok = 0, needsCreds = 0, disabled = 0, failed = 0;
  for (const p of providers) {
    const def = p.definition;
    if (!def.enabled) { disabled++; console.log(`⏸  ${def.id.padEnd(28)} disabled — ${def.disabledReason ?? 'n/a'}`); continue; }
    if (def.credentials && !def.credentials.env.every((k) => process.env[k])) {
      needsCreds++;
      console.log(`🔑 ${def.id.padEnd(28)} needs credentials: ${def.credentials.env.join(', ')} (${def.credentials.howTo})`);
      continue;
    }
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8000);
    try {
      const result = await p.probe?.(controller.signal);
      clearTimeout(t);
      if (!result || result.ok) { ok++; console.log(`✅ ${def.id.padEnd(28)} [${def.tier}/${def.cost}] ${result?.detail ?? 'reachable'}`); }
      else { failed++; console.log(`❌ ${def.id.padEnd(28)} [${def.tier}/${def.cost}] ${result.detail}`); }
    } catch (err) {
      clearTimeout(t);
      failed++;
      console.log(`❌ ${def.id.padEnd(28)} ${(err as Error).message}`);
    }
  }

  console.log(`\n${ok} ok · ${needsCreds} need credentials · ${disabled} disabled · ${failed} failed (of ${providers.length})`);
}

main();
