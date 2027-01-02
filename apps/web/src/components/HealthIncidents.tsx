import { useState } from 'react';
import type { IncidentReport } from '@pc-scout/core';
import { duration, num } from '../lib/data-health.js';

const notes = {
  paused: 'Maintenance pause. Checks are suspended for this provider.',
  invalid: 'Review invalid saved filters and source access before enabling checks.',
  sparse: 'Too few measured jobs. Missing checks and cached responses cannot establish normal operation.',
  quiet: 'No signal crossed its threshold in this sample.',
  open: 'Review active signals before relying on recent collection.',
  resolved: 'A complete network check cleared the latest signals in this sample.',
};
const advice = {
  overdue: ['Check overdue', 'Review worker availability, shared limits and cooldowns. A cache hit cannot clear this gap.'],
  failure: ['Repeated failures', 'Check provider status and credentials locally. Respect the retry window.'],
  empty: ['Unusually empty input', 'Compare saved queries and source availability with previously nonempty reads.'],
  layout: ['Possible format change', 'Inspect layout errors and reconciliation gaps in Inventory → Source quality.'],
};
function time(ms: number | null) {
  return ms == null ? 'Unknown' : new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

export function HealthIncidents({ report }: { report: IncidentReport }) {
  const [id, select] = useState('');
  const [open, filter] = useState(false);
  const active = report.providers.filter(p => p.status === 'open');
  const visible = open ? active : report.providers;
  const row = visible.find(p => p.provider === id) ?? active[0] ?? visible[0];
  return <section aria-labelledby="incident-heading">
    <div className="dh-row">
      <h3 id="incident-heading">Collection incidents</h3>
      <strong>{num(active.length)} providers with open signals</strong>
    </div>
    {!report.tracking ? <p>No job tracking in this snapshot.</p> :
      !report.providers.length ? <p>No saved provider schedules to assess.</p> : <>
        <div className="dh-row">
          {row && <select aria-label="Incident provider" value={row.provider} onChange={e => select(e.target.value)}>
            {visible.map(p => <option key={p.provider} value={p.provider}>{p.provider} · {p.status}</option>)}
          </select>}
          <label><input type="checkbox" checked={open} onChange={e => filter(e.target.checked)} /> Open only</label>
        </div>
        {row && <div aria-live="polite">
          <p><strong>{row.provider}</strong> · {notes[row.status]}</p>
          {row.schedule === 'active' && <>
            <small>{num(row.measured)} of {num(row.sampled)} sampled jobs measured · Target {duration(row.targetMs)}
              {' '}· Interval {duration(row.cadenceMs)} · Allowed gap {duration(row.expectedMs)}</small>
            <p>Last complete read · {time(row.lastComplete)}<br />Earliest local check · {time(row.nextMs)}</p>
            <small>Access, worker state and new reservations may delay collection. A dash means no provider or wildcard target.</small>
          </>}
          {row.signals.map(s => <div key={s.reason}>
            <h4>{advice[s.reason][0]} · {s.state}</h4>
            <small>{num(s.support)} measured jobs · Detected {time(s.sinceMs)}</small>
            <p>{s.resolvedMs == null ? advice[s.reason][1] : 'Cleared ' + time(s.resolvedMs)}</p>
          </div>)}
        </div>}
        <details><summary>How these signals work</summary>
          <p>At most {report.sampleLimit} terminal jobs per provider in seven days. Only the final attempt counts.
            Look for {report.minimumJobs} measured jobs before evaluating overdue checks or a streak of failures,
            format errors or empty results. Empty streaks require earlier nonempty input. Queries can change.</p>
          <p>Overdue checks allow one lease beyond the longer of the target or schedule interval. Listing stock
            deadlines stay unchanged. Episodes are reconstructed locally using current settings. No alerts are sent.</p>
        </details>
      </>}
  </section>;
}
