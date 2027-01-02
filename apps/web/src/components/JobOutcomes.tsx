import type { JobReport } from '@pc-scout/core';
import { duration, num } from '../lib/data-health.js';

export function JobOutcomes({ report: r }: { report: JobReport | null }) {
  if (!r) return <p>Scheduled job tracking is unavailable in this snapshot.</p>;
  const incomplete = r.partial + r.inconclusive + r.deferred;
  return <section aria-labelledby="job-heading">
    <h3 id="job-heading">Scheduled source jobs</h3>
    <p>Each source counts once per saved-search window, including retries. Shows jobs opened in the past
      seven days plus older work still open.</p>
    <div className="dh-grid">
      <div><h4>Current queue</h4><dl>
        <div><dt>Due before window opens</dt><dd>{num(r.dueBeforeOpen)}</dd></div>
        <div><dt>Due within open windows</dt><dd>{num(r.due)}</dd></div>
        <div><dt>Running</dt><dd>{num(r.running)}</dd></div>
        <div><dt>Queued or delayed</dt><dd>{num(r.queued)}</dd></div>
        <div><dt>Interrupted / abandoned</dt><dd>{num(r.interrupted)} / {num(r.abandoned)}</dd></div>
      </dl></div>
      <div><h4>{num(r.jobs)} tracked jobs</h4><dl>
        <div><dt>Complete</dt><dd>{num(r.complete)}</dd></div>
        <div><dt>Failed</dt><dd>{num(r.failed)}</dd></div>
        <div><dt>Incomplete</dt><dd>{num(incomplete)}</dd></div>
        <div><dt>Cancelled</dt><dd>{num(r.cancelled)}</dd></div>
        <div><dt>Recovered / late</dt><dd>{num(r.recovered)} / {num(r.late)}</dd></div>
      </dl></div>
      <div><h4>Queue timing</h4><dl>
        <div><dt>P95 to first lease</dt><dd>{duration(r.p95Ms)}</dd></div>
        <div><dt>Timed / claimed</dt><dd>{num(r.timed)} / {num(r.claimed)}</dd></div>
        <div><dt>Saved rows · hour / day</dt><dd>{num(r.rowsHour)} / {num(r.rowsDay)}</dd></div>
      </dl><small>Last complete check in this group · {r.lastCompleteMs == null ? 'None' :
        new Date(r.lastCompleteMs).toISOString().replace('T', ' ')}</small></div>
    </div>
    {(r.abandoned > 0 || r.failed > 0) && <p>Inspect worker availability and source errors before resuming a schedule.</p>}
    <details><summary>Reconcile attempts and leases</summary>
      <p>{num(r.attempts)} committed attempts · {num(r.linked)} linked events · {num(r.residual)} unmatched within jobs.
        {' '}{num(r.unmapped)} scheduled runs saved in seven days lack a retained mapping.</p>
      <p>{num(r.leases)} grants · {num(r.renewals)} renewals · {num(r.releases)} releases · {num(r.expirations)} expirations
        {' '}· {num(r.deferrals)} deferrals. A lease can expire before its first attempt.</p>
      <p>Incomplete includes {num(r.partial)} partial, {num(r.deferred)} deferred and {num(r.inconclusive)} inconclusive.
        Recovery requires a complete network check after a retry or interruption. Late means finishing at least one
        interval after the original due time. These two counts overlap other outcomes.</p>
      <small>Due counts may include interrupted and abandoned jobs or siblings waiting for a shared lease.
        Timing uses original due times where recorded. Rows use database save time and include retained scheduled
        observations only.</small>
    </details>
  </section>;
}
