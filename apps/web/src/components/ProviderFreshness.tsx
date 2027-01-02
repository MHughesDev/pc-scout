import { useState } from 'react';
import type { DataHealth, ProviderAges } from '@pc-scout/core';
import { duration, num, rate } from '../lib/data-health.js';

const labels: Record<keyof ProviderAges['clocks'], string> = {
  observation: 'Latest observation', publication: 'Published by source', collection: 'Collection finished',
  verification: 'Successful read', stockSignal: 'Confirmed stock signal', priceChange: 'Last price change',
  stockChange: 'Last availability change',
};

export function ProviderFreshness({ data }: { data: DataHealth }) {
  const [id, select] = useState('');
  const rows = data.providers.filter(p => p.listings && p.verification);
  const selected = rows.find(r => r.provider === id) ?? rows[0];
  const ages = selected?.ageBreakdown;
  const check = selected?.verification;
  return <section aria-labelledby="verification-heading">
    <div className="dh-row">
      <h3 id="verification-heading">Provider freshness</h3>
      {selected && <select aria-label="Freshness provider" value={selected.provider} onChange={e => select(e.target.value)}>
        {rows.map(p => <option key={p.provider} value={p.provider}>{p.provider} · {num(p.listings)} listings</option>)}
      </select>}
    </div>
    {!check ? <p>No retained listings to measure.</p> : <>
      <p>Current stock needs an explicit availability signal from a complete, uncached check within a configured target.</p>
      <div className="dh-row" aria-live="polite">
        {check.eligible ? <>
          <meter aria-label="Verified within target" value={check.compliant} max={check.eligible} />
          <strong>{num(check.compliant)} of {num(check.eligible)} within target · {rate(check.compliant, check.eligible)}</strong>
          <span>{num(check.overdue)} overdue · {num(check.inconclusive)} inconclusive</span>
        </> : <strong>No eligible listings with a measured target.</strong>}
      </div>
      {check.eligible > 0 && <small>Targets by listing count · {Object.entries(check.targets)
        .map(([minutes, n]) => minutes + ' min × ' + num(n)).join(' · ')}</small>}
      <small>Excluded · {num(check.excluded.noTarget)} without targets · {num(check.excluded.file)} imported ·{' '}
        {num(check.excluded.inactive)} inactive or wanted · {num(check.excluded.invalidTime)} invalid clocks</small>
      {check.overdue > 0 && <p>Review the provider schedule and request budget before collecting again.</p>}
      {check.inconclusive > 0 && <p>Inspect incomplete reads, missing stock signals and cache evidence in Inventory.</p>}
      {check.excluded.noTarget > 0 && <p>Set a provider or market target to track compliance. Default display windows only govern stock visibility.</p>}
      {ages && <>
        <p>Evidence ages for the latest {num(ages.sampled)} listings · {num(ages.omitted)} omitted.
          Change and verification checks inspect up to {ages.historyLimit} observations per listing.</p>
        <div className="dh-scroll" tabIndex={0} role="region" aria-label="Provider evidence ages">
          <table><thead><tr><th>Clock</th><th>Measured</th><th>Excluded</th><th>Mean</th><th>Median</th><th>P95</th></tr></thead>
            <tbody>{(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
              const clock = ages.clocks[key];
              return <tr key={key}><th scope="row">{labels[key]}</th><td>{num(clock.measured)}</td>
                <td>{num(clock.excluded)}</td><td>{duration(clock.meanMs)}</td>
                <td>{duration(clock.medianMs)}</td><td>{duration(clock.p95Ms)}</td></tr>;
            })}</tbody>
          </table>
        </div>
        <small>Missing or invalid clocks display a dash when no usable values remain. A successful read may lack stock information.
          History boundaries · {num(ages.stopped.history_limit)} depth limits · {num(ages.stopped.time_tie)} time ties ·{' '}
          {num(ages.stopped.new_series)} changed identities or terms.</small>
      </>}
    </>}
  </section>;
}
