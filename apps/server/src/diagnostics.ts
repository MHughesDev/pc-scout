import type { Provider, ProviderProbe } from '@pc-scout/core';
import { defaultRegistry, scoutMode, startProviderQuality } from '@pc-scout/providers';
import { sourceConfiguration } from './sources.js';

async function inspect(provider: Provider, targeted: boolean) {
  const config = sourceConfiguration(provider);
  const state = config.state === 'ready' ? 'unprobed' : config.state;
  const reason = config.retail?.access ?? (state === 'disabled' ? config.instructions :
    state === 'needs_credentials' && !config.missing.length ? 'check_scope_and_format' : undefined);
  const base = { id: config.id, state, missing: config.missing, reason };
  if (!targeted || state !== 'unprobed' || !provider.probe) return base;
  const quality = startProviderQuality();
  const signal = AbortSignal.timeout(8000);
  let probe: ProviderProbe;
  try {
    probe = await quality.run(() => provider.probe!(signal));
  } catch {
    probe = { ok: false, state: 'failed', detail: signal.aborted ? 'timeout' : 'fetch_or_parse_error' };
  }
  const { requests, cacheHits, sourceRows, extractionRejected, layoutErrors, reasons } =
    quality.snapshot({ listings: [], rawReceived: probe.received ?? 0 });
  const detail = /^(?:http_[1-5]\d\d|timeout|policy_block|circuit_open|partial|fetch_or_parse_error)$/.test(probe.detail ?? '')
    ? probe.detail : undefined;
  const usable = probe.usable ?? 0;
  const result = signal.aborted || layoutErrors ? 'failed'
    : probe.ok && usable > 0 && requests > 0 && !cacheHits ? (detail === 'partial' ? 'partial' : 'usable')
    : probe.state === 'empty' && extractionRejected === 0 ? 'empty'
    : probe.state === 'rejected' || probe.state === 'empty' ? 'rejected' : 'failed';
  return {
    ...base, state: result, reason: signal.aborted ? 'timeout' : layoutErrors ? 'invalid_layout' : detail,
    checkedAt: new Date().toISOString(), requests, cacheHits, sourceRows, extractionRejected,
    received: probe.received, usable, reasons,
  };
}

/** No ambient fan-out, even in live mode. Parse all arguments before starting a request. */
export async function diagnose(args: string[], providers = defaultRegistry.all()) {
  const options = args.filter(a => a !== '--json');
  const id = options[0]?.match(/^--provider=([a-z0-9_-]+)$/)?.[1];
  const selected = id ? providers.filter(p => p.definition.id === id) : providers;
  if (options.length > 1 || options.length && (!id || selected.length !== 1) ||
      args.length - options.length > 1) throw new TypeError('Invalid source selection');
  const mode = scoutMode();
  const targeted = !!id && mode === 'live';
  const rows = [];
  const totals: Record<string, number> = {};
  for (const provider of selected) {
    const row = await inspect(provider, targeted);
    rows.push(row);
    totals[row.state] = (totals[row.state] ?? 0) + 1;
  }
  return { mode, targeted, totals, rows };
}
