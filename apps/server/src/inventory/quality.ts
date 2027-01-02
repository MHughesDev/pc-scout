import { quarantineWriter } from './source-quarantine.js';
import { funnelWriter } from './source-funnel.js';
import { QUALITY_REASONS, type ProviderRunStatus } from '@pc-scout/core';
import type { DatabaseSync } from 'node:sqlite';

/** Only measurements for attempted, instrumented adapters belong here.
 * Unmeasured attempts are never silently converted into zero-row reads.
 * Every value is copied explicitly. Never serialize a provider-supplied object. */
export function qualityWriter(db: DatabaseSync) {
  const funnel = funnelWriter(db);
  const quarantine = quarantineWriter(db);
  const wire = db.prepare('INSERT INTO http_outcomes(run_id,provider,ok) VALUES(?,?,?)');
  const insert = db.prepare(`
    INSERT INTO provider_quality(
      run_id, provider, requests, cache_hits, source_rows, extraction_rejected, duplicates, capped,
      raw_received, normalization_rejected, unavailable, post_filtered, matched, layout_errors,
      partial, unreconciled, reasons
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  return (runId: string, status: ProviderRunStatus, normalized: number) => {
    const q = status.quality;
    if (!q) return;
    let invalid = false;
    const count = (value: number) => {
      if (Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000) return value;
      invalid = true;
      return 0;
    };
    const reasons: Record<string, number> = {};
    let explained = 0;
    for (const code of QUALITY_REASONS) {
      const n = count(q.reasons?.[code] ?? 0);
      if (n) reasons[code] = n;
      explained += n;
    }
    const requests = count(q.requests);
    const measured = !invalid && q.successfulRequests !== undefined &&
      Number.isSafeInteger(q.successfulRequests) && q.successfulRequests >= 0 && q.successfulRequests <= requests;
    if (q.successfulRequests !== undefined && !measured) invalid = true;
    const cacheHits = count(q.cacheHits);
    const source = count(q.sourceRows);
    const excluded = count(q.extractionRejected);
    const duplicates = count(q.duplicates);
    const capped = count(q.capped);
    const rejected = count(status.rejected ?? 0);
    const input = count(status.rawReceived ?? (status.fetched + rejected));
    const unavailable = count(q.unavailable);
    const filtered = count(status.postFiltered ?? 0);
    const kept = count(status.kept);
    const layouts = count(q.layoutErrors);
    const display = status.display;
    const unique = display ? count(display.unique) : null;
    const duplicatesAfter = display ? count(display.duplicateIds) : null;
    const visible = display ? count(display.visible) : null;
    const grouped = display ? count(display.grouped) : null;
    const omitted = display ? count(display.omitted) : null;
    const retries = q.retryRequests != null || display ? count(q.retryRequests ?? 0) : null;
    const residual = unique === null ? null : Math.abs(normalized - unique - duplicatesAfter!) +
      Math.abs(unique - kept - filtered) + Math.abs(kept - visible! - grouped! - omitted!);
    // Normalized duplicates can reach the storage stage. Display filters only
    // see unique offers. Explicitly unavailable offers remain in inventory.
    const inconsistent = invalid || !!residual || (retries ?? 0) > requests || source !== excluded + duplicates + capped + input ||
      input !== rejected + normalized || status.fetched !== normalized ||
      explained !== excluded + rejected + layouts || unavailable > normalized ||
      kept + filtered > normalized;

    insert.run(runId, status.providerId, requests, cacheHits, source, excluded, duplicates, capped,
      input, rejected, unavailable, filtered, kept, layouts, Number(!!status.truncated),
      Number(inconsistent), JSON.stringify(reasons));
    funnel.run(runId, status.providerId, unique, duplicatesAfter, visible, grouped, omitted, retries, residual);
    quarantine(runId, status.providerId, reasons);
    if (measured && requests) wire.run(runId, status.providerId, q.successfulRequests!);
  };
}
