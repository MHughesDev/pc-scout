import React, { useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';
import video from '../data/video-gpu.json' with { type: 'json' };

const num = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 7 });
type Release = {
  available: true;
  release: { published: string; sha256: string; eligible: number; scanned: number };
  comparison: { sampleDate: string; sample: number; identical: number; shared: number; changed: number;
    sampleOnly: number; releaseOnly: number; sameArchive: boolean };
  total: number; offset: number;
  items: { device: string; version: string; platform: string; backend: string; submissions: number;
    monster: number; junkshop: number; classroom: number; average: number; lowest: number; highest: number }[];
};
type Response = Release | { available: false };

export function ReleaseResults({ page }: { page: Release }) {
  const { release, comparison } = page;
  return <>
    <p>Imported {release.published} archive · {num(release.eligible)} eligible submissions from {num(release.scanned)} source records.
      Compared with the {num(comparison.sample)} selected on {comparison.sampleDate}, {num(comparison.shared)} IDs overlap,
      {' '}{num(comparison.identical)} are identical and {num(comparison.changed)} differ.
      {' '}{num(comparison.releaseOnly)} IDs appear only in the import and {num(comparison.sampleOnly)} only in the sample.</p>
    <p>Mean samples per minute by scene. The total column averages individual scores and shows the observed range.
      Device labels may cover several configurations. Keep versions and platforms separate.</p>
    <p role="status">{num(page.total)} matching groups</p>
    {!!page.items.length && <div className="bench-table" tabIndex={0} role="region" aria-label="Blender device and scene averages">
      <table><thead><tr><th>Device</th><th>Version</th><th>Platform</th><th>Runs</th>
        <th>Monster</th><th>Junkshop</th><th>Classroom</th><th>Total · range</th></tr></thead>
        <tbody>{page.items.map((r, i) => <tr key={i}><td>{r.device}</td><td>{r.version}</td>
          <td>{r.backend} · {r.platform}</td><td>{num(r.submissions)}</td>
          <td>{num(r.monster)}</td><td>{num(r.junkshop)}</td><td>{num(r.classroom)}</td>
          <td>{num(r.average)} · {num(r.lowest)}–{num(r.highest)}</td></tr>)}</tbody>
      </table>
    </div>}
  </>;
}

export function BlenderArchive() {
  const [text, setText] = useState('');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ url: string; page?: Response }>();
  const url = '/api/benchmarks/blender?' + new URLSearchParams({ q: text.trim(), offset: String(offset) });
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<Response>(url, controller.signal).then(page => {
        if (!controller.signal.aborted) setResult({ url, page });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url }); });
    }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url]);
  const page = result?.url === url ? result.page : undefined;
  return <section>
    <h2>Local Blender archive</h2>
    {result?.page?.available && <div className="bench-controls"><label>Device, Blender version, OS or backend
      <input type="search" maxLength={100} value={text} onChange={e => { setText(e.target.value); setOffset(0); }} />
    </label></div>}
    {result?.url !== url ? <p role="status">Reading local release…</p> :
      !page ? <p role="alert">Local Blender archive is incomplete or unavailable. Finish the import and reload.</p> :
      !page.available ? <p>No full archive configured. The selected sample remains available.
        {' '}<a href="https://github.com/MHughesDev/pc-scout/blob/Main/docs/BENCHMARKS.md#full-blender-archive"
          target="_blank" rel="noreferrer">Import a permitted local ZIP</a>.</p> :
      <>
        <ReleaseResults page={page} />
        {page.total > 30 && <div className="bench-controls">
          <button disabled={!offset} onClick={() => setOffset(offset - 30)}>Previous</button>
          <span>{offset + 1}–{offset + page.items.length} of {num(page.total)}</span>
          <button disabled={offset + page.items.length >= page.total} onClick={() => setOffset(offset + 30)}>Next</button>
        </div>}
      </>}
  </section>;
}

const cards = [...new Set(video.rows.map(r => r.gpu))];
const successful = video.rows.filter(r => r.status === 'ok').length;

export function VideoResults() {
  const [gpu, setGpu] = useState('');
  const [status, setStatus] = useState('ok');
  const rows = video.rows.filter(r => (!gpu || r.gpu === gpu) && (!status || status === r.status));
  return <section>
    <h2>GPU video workload timings</h2>
    <p><a href={video.url} target="_blank" rel="noreferrer">{video.credit}</a> ·{' '}
      <a href={video.terms} target="_blank" rel="noreferrer">{video.license}</a>. {video.changes}</p>
    <p>{successful} completed and {video.rows.length - successful} failed runs across {cards.length} reported cards.
      Elapsed time includes model loading. Failed runs measure time to failure. Compare only identical workloads and settings.</p>
    <div className="bench-controls">
      <label>Graphics card<select value={gpu} onChange={e => setGpu(e.target.value)}>
        <option value="">All reported cards</option>{cards.map(card => <option key={card}>{card}</option>)}
      </select></label>
      <label>Outcome<select value={status} onChange={e => setStatus(e.target.value)}>
        <option value="ok">Completed</option><option value="failed">Failed</option><option value="">All runs</option>
      </select></label>
      <span role="status">{rows.length} matching runs</span>
    </div>
    {!!rows.length && <div className="bench-table" tabIndex={0} role="region" aria-label="Video workload runs">
      <table><thead><tr><th>Source line</th><th>Card</th><th>Test · settings</th><th>Outcome</th>
        <th>Minutes</th><th>Peak GPU GiB</th><th>Peak RAM GiB</th><th>Output</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.line}>
          <td><a href={video.csv + '#L' + r.line} target="_blank" rel="noreferrer">{r.line}</a></td>
          <td>{r.gpu}</td><td>{r.test} · {r.settings}</td><td>{r.status === 'ok' ? 'Completed' : 'Failed'}</td>
          <td>{r.minutes}</td><td>{r.gpu_mem_gib}</td><td>{r.ram_gib}</td>
          <td>{r.video ? r.video + (r.sound === 'yes' ? ' · audio' : ' · silent') : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
