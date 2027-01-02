import React, { useState } from 'react';
import { displayPath, type DisplayLayout } from '@pc-scout/core';

export function SignalResult({ layout }: { layout:DisplayLayout }) {
  const { checks,status,limitingHop,incomplete } = displayPath(layout);
  return <div role="status">
    <p><strong className={status}>{status}</strong>{limitingHop && <> · Limiting hop <b>{limitingHop}</b></>}</p>
    {incomplete.map(s => <p key={s}>Missing monitor for {s}</p>)}
    <div role="region" aria-label="Display path requirements" tabIndex={0}>
      <table><thead><tr><th>Hop</th><th>Source</th><th>Matching modes</th><th>Blocked</th><th>Unknown</th></tr></thead>
        <tbody>{checks.map(c=><tr key={c.id}><td>{c.id}</td><td>{c.source ?? 'Missing'}</td>
          <td>{c.matching}</td><td>{c.blocked.join(', ') || '—'}</td><td>{c.missing.join(', ') || '—'}</td></tr>)}</tbody>
      </table>
    </div>
  </div>;
}

// Begin with unknown capabilities and no source. Only the local user can supply
// an installation. Example dimensions are a request, never device evidence.
const initial:DisplayLayout = {
  modes:[{screen:'A',width:1920,height:1080,hz:60}],
  hops:[{id:'Computer',kind:'host',screens:['A'],output:'DP'},
    {id:'Cable',kind:'cables_adapters',screens:['A'],input:'DP',output:'DP'},
    {id:'Panel',kind:'monitor',screens:['A'],input:'DP'}],
};

export function SignalPath() {
  const [layout,set] = useState<DisplayLayout>();
  const [error,fail] = useState(false);
  return <details className="epa-fields">
    <summary>Check a display path · host, dock, cables and screens</summary>
    <p>Enter the selected layout and documented modes. The example asks for 1080p at 60 Hz with no assumed support.
      This check stays in this tab. It uses only the evidence you supply.</p>
    <form onChange={()=>{set(undefined); fail(false);}} onSubmit={e=>{
      e.preventDefault();
      try {
        const data = JSON.parse(String(new FormData(e.currentTarget).get('layout'))) as DisplayLayout;
        displayPath(data);
        set(data);
      } catch { fail(true); set(undefined); }
    }}>
      <label>Signal path JSON
        <textarea name="layout" rows={10} maxLength={64000} style={{width:'100%',fontFamily:'monospace'}}
          defaultValue={JSON.stringify(initial,null,2)} spellCheck={false}/>
      </label>
      <p>Give each hop a source and video support. List complete simultaneous modes under options.
        For USB-C video include altMode. Set exhaustive only for a complete table.</p>
      <button className="chip chip-active" type="submit">Check layout</button>
    </form>
    {error && <p role="alert">Check the JSON, unique hop IDs, screen names, directions and mode values.</p>}
    {layout && <SignalResult layout={layout}/>}
  </details>;
}
