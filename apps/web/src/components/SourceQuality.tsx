import { useEffect, useState } from 'react';
import { observedAt, readInventory } from '../lib/inventory.js';
import { attemptRate, usableTrend } from '../lib/source-quality.js';
import type { QualityReport, SourceReport } from '../lib/source-quality.js';

const when = (value: number | null) => value === null ? 'None recorded' : observedAt(value);

function Breakdown({ row }: { row: SourceReport }) {
  const { current: c, previous: p } = row;
  const f = c.funnel;
  const rejected = c.extractionRejected + c.rejected + c.storageRejected;
  const reasons = Object.entries(c.reasons).sort((a, b) => b[1] - a[1]);
  const groups: [string, [string, number][]][] = [
    ['Attempts', [['Failed', c.failures], ['Partial', c.partial], ['Empty', c.empty], ['Layout errors', c.layoutErrors], ['Inconsistent counts', c.unreconciled]]],
    ['Collection', [['Requests', c.requests], ['Cache hits', c.cacheHits], ['Pages', c.pages], ['Source rows', c.sourceRows]]],
    ['Extraction', [['Rejected', c.extractionRejected], ['Duplicates', c.duplicates], ['Over limit', c.capped], ['Passed on', c.rawReceived]]],
    ['Validation', [['Rejected', c.rejected], ['Normalized', c.normalized], ['Of those, unavailable', c.unavailable]]],
    ['Search', [['Filtered out', c.postFiltered], ['Matched', c.matched]]],
    ['Storage', [['Rejected', c.storageRejected], ['Repeated', c.repeated], ['Saved observations', c.observed]]],
  ];
  if (reasons.length) groups.push(['Recorded reasons', reasons]);
  return (
    <div className="quality-breakdown">
      <p>Last completed read {when(row.lastSuccessMs)} · Runs with stored observations in previous period {attemptRate(p.usableRuns, p.attempts)}</p>
      {f && <>
        <p>Complete network runs · {attemptRate(f.completeNetwork, c.attempts)}. HTTP 2xx ·{' '}
          {f.httpOk === null ? 'unmeasured' : attemptRate(f.httpOk, f.httpMeasured)}.
          {' '}Retry requests · {f.retries ?? '—'} across {f.retrySupport} measured runs.</p>
        <p>Page duplicates · {c.unreconciled || !c.sourceRows ? '—' : attemptRate(c.duplicates, c.sourceRows)}.
          {' '}Rejected rows · {c.unreconciled || !c.sourceRows ? '—' : attemptRate(rejected, c.sourceRows)}.
          {' '}Storage repeats · {f.storageRepeats} duplicate IDs and {f.cacheHolds} cached rows.</p>
        <p>Final snapshots · {f.displaySupport} of {c.attempts} measured runs.
          {' '}{f.uniqueIds ?? '—'} unique offers · {f.duplicateIds ?? '—'} repeated IDs · {f.visibleRows ?? '—'} primary rows ·{' '}
          {f.groupedMembers ?? '—'} grouped alternatives · {f.omittedByLimit ?? '—'} beyond the result limit.</p>
        <p>Unexplained differences · {f.extractionGap} extraction · {f.normalizationGap} normalization ·{' '}
          {f.storageGap} storage · {f.displayGap ?? '—'} display. Dashes mean unmeasured.</p>
      </>}
      <div className="quality-counts">
        {groups.map(([title, entries]) => (
          <div key={title}>
            <strong>{title}</strong>
            <dl>
              {entries.map(([label, count]) => <div key={label}><dt>{label.replace(/[_-]/g, ' ')}</dt><dd>{count.toLocaleString()}</dd></div>)}
            </dl>
          </div>
        ))}
      </div>
      <p>Active rejection notices · {row.notices ?? '—'}. This private queue holds reason counts for seven days,
        up to 512 notices across sources. It stores no original listings.</p>
      {!reasons.length && <p>No reasons recorded for this period.</p>}
    </div>
  );
}

function Source({ row }: { row: SourceReport }) {
  const [open, setOpen] = useState(false);
  const c = row.current;
  return (
    <details className="quality-row" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="quality-line">
          <strong>{row.provider}</strong>
          <span><small>Completed</small>{attemptRate(c.successes, c.attempts)}</span>
          <span><small>Stored results</small>{attemptRate(c.usableRuns, c.attempts)}</span>
          <span><small>Storage trend</small>{usableTrend(c, row.previous)}</span>
          <span><small>Last stored</small>{when(row.lastUsableMs)}</span>
        </span>
      </summary>
      {open && <Breakdown row={row} />}
    </details>
  );
}

function Report({ days }: { days: number }) {
  const [report, setReport] = useState<QualityReport | null>();
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readInventory<QualityReport>('/api/collection/quality?days=' + days, controller.signal)
      .then(data => {
        if (data.days !== days || !Array.isArray(data.providers)) throw new Error('Unexpected report');
        if (!controller.signal.aborted) setReport(data);
      })
      .catch(() => { if (!controller.signal.aborted) setReport(null); });
    return () => controller.abort();
  }, [days, reload]);

  if (report === undefined) return <p role="status">Loading source quality…</p>;
  if (report === null) return (
    <p role="alert">Could not load source quality. <button type="button" onClick={() => { setReport(undefined); setReload(n => n + 1); }}>Retry</button></p>
  );
  if (!report.providers.length) return <p role="status">No measured live searches in this period. Try a wider window or run a live search.</p>;
  return <>
    <p>Through {observedAt(report.asOfMs)} · Both rates use all measured attempts for that source. Completed reads can be partial or empty.
      A run with stored results saved at least one observation, including unavailable offers. Reused listing responses count as repeats and cannot update inventory. Trend compares that rate with the preceding {days === 1 ? '24 hours' : days + ' days'} in percentage points (pp).</p>
    <p>Expand a source for counts and reasons. Last read and last stored dates cover both periods. Validation turns extracted rows into normalized offers,
      including unavailable ones. Search filters and duplicate checks limit matches. Storage can save offers outside your filters.
      Counts from different stages overlap.</p>
    <div className="quality-list">
      {report.providers.map(row => <Source key={row.provider} row={row} />)}
    </div>
  </>;
}

export function SourceQuality() {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(7);
  return (
    <details className="quality" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Source quality</summary>
      {open && <>
        <label>Measurement window <select value={days} onChange={event => setDays(Number(event.target.value))}>
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
        </select></label>
        <p>Across all live searches, independent of the filters below. Demo runs and searches before measurement began are excluded.</p>
        <Report days={days} key={days} />
      </>}
    </details>
  );
}
