import { useState } from 'react';
import type { DataHealth } from '@pc-scout/core';
import { num } from '../lib/data-health.js';
import { storageGrowth } from '../lib/storage-growth.js';

const labels = { database: 'Database file', wal: 'Write-ahead log', shared: 'Shared memory',
  archives: 'Archive objects', publications: 'Local publications', backups: 'Backup copies' };
const states = { measured: 'Measured', memory: 'In memory', unconfigured: 'Directory unset',
  unavailable: 'Check access', limit: 'Scan limit reached' };
const quantity = (n: number | null) => n === null ? '—' : num(n);

export function StorageFootprint({ data }: { data: DataHealth }) {
  const [range, setRange] = useState(30);
  const [gaps, setGaps] = useState(false);
  const report = data.footprint;
  if (!report) return <section><h3>Storage footprint</h3><p>Storage samples unavailable.</p></section>;
  const { classes, available, retention } = report;
  const growth = storageGrowth(report.series, range);
  const rows = gaps ? growth.rows.filter(row => row.bytes === null) : growth.rows;
  return <section aria-label="Storage footprint">
    <div className="dh-row"><h3>Storage footprint</h3>
      <select aria-label="Storage history" value={range} onChange={e => setRange(Number(e.target.value))}>
        {[7, 30, 365].map(n => <option key={n} value={n}>{n} UTC days</option>)}
      </select>
    </div>
    <p>{num(data.products)} products · {num(data.listings)} listings · {num(data.observations)} retained observations</p>
    <div className="dh-metrics">
      <div><span>Logical bytes</span><strong>{num(data.databaseBytes)}</strong></div>
      <div><span>Reusable bytes</span><strong>{num(data.freeBytes)}</strong></div>
      <div><span>WAL bytes</span><strong>{quantity(classes.wal.bytes)}</strong></div>
      <div><span>Volume free · GiB</span><strong>{available == null ? '—' : (available / 2 ** 30).toFixed(2)}</strong></div>
    </div>
    <h4>Daily storage · bytes</h4>
    <p role="status">{growth.delta === null ? 'Two sampled days needed for growth.' :
      <>Net change · {num(growth.delta)} bytes from {growth.first!.date} to {growth.last!.date}.</>}
      {' '}{growth.missing} of {range} days unsampled.</p>
    {growth.first && <svg width="100%" height="90" viewBox={'0 0 ' + range * 5 + ' 90'}
      preserveAspectRatio="none" role="img" aria-label="Logical database size at the last recorded run per UTC day. Gaps are unsampled.">
      {growth.rows.map(({ date, bytes }, i) => {
        const height = bytes === null ? 3 : Math.max(1, 90 * bytes / growth.peak);
        return <rect key={date} x={5 * i} y={90 - height} width={4} height={height}
          fill={bytes === null ? 'var(--border)' : 'var(--accent)'}>
          <title>{date} · {bytes === null ? 'Unsampled' : num(bytes) + ' bytes'}</title>
        </rect>;
      })}
    </svg>}
    <small>Logical bytes include reusable SQLite pages. The last recorded run per UTC day supplies each bar.
      Today is partial. Missing dates carry no estimate.</small>
    <details><summary>Daily values and gaps</summary>
      <label><input type="checkbox" checked={gaps} onChange={e => setGaps(e.target.checked)} /> Unsampled days only</label>
      {!rows.length ? <p>Every date has a sample.</p> :
        <dl>{rows.map(row => <div key={row.date}><dt>{row.date}</dt><dd>{row.bytes == null ? 'Unsampled' : num(row.bytes)}</dd></div>)}</dl>}
    </details>
    <h4>Local file usage</h4>
    <div className="dh-scroll" tabIndex={0} role="region" aria-label="Storage classes"><table>
      <thead><tr><th>File class</th><th>Status</th><th>Files</th><th>Bytes</th><th>Allocated bytes</th><th>Hard links omitted</th><th>Skipped</th></tr></thead>
      <tbody>{(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
        const item = classes[key];
        return <tr key={key}><th scope="row">{labels[key]}</th><td>{states[item.state]}</td>
          <td>{quantity(item.files)}</td><td>{quantity(item.bytes)}</td><td>{quantity(item.allocated)}</td>
          <td>{quantity(item.links)}</td><td>{quantity(item.skipped)}</td></tr>;
      })}</tbody>
    </table></div>
    <small>Filesystem scan started {new Date(report.sampledMs).toISOString()}. Free space applies to the database volume.
      Files can change during the scan. Shared files count once in table order. Skips include symlinks.
      Configure private directories to measure archives, publications and backups.</small>
    <h4>Retention changes</h4>
    {!retention ? <p>No validated comparison. Run the offline comparison on two private snapshots.</p> : <>
      <p>Operator-reported {retention.operation} · file timestamps {new Date(retention.before.modifiedMs).toISOString()}
        {' '}to {new Date(retention.after.modifiedMs).toISOString()}</p>
      <div className="dh-scroll"><table><thead><tr><th>Measure</th><th>Before</th><th>After</th><th>Change</th></tr></thead>
        <tbody>{(['bytes', 'reusable', 'products', 'offers', 'observations', 'decisions', 'corrections'] as const).map(key =>
          <tr key={key}><th scope="row">{key === 'reusable' ? 'reusable bytes' : key}</th>
            <td>{num(retention.before[key])}</td><td>{num(retention.after[key])}</td>
            <td>{num(retention.after[key] - retention.before[key])}</td></tr>)}</tbody></table></div>
      <small>Snapshot file sizes can reflect backup repacking. Deleting rows can leave the live file unchanged.</small>
    </>}
  </section>;
}
