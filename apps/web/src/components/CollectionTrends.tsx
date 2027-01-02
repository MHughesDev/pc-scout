import { useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';
import { num } from '../lib/data-health.js';

const names = { products:'New products · local receipt', observed:'Search observations · source time',
  saved:'Search observations · local receipt', importedProducts:'New products · file receipt',
  fileObserved:'File observations · source time', fileSaved:'File observations · local receipt',
  legacy:'Legacy observations · unknown receipt', legacyFile:'Legacy imports · unknown receipt' };
type Key = keyof typeof names;
type Bucket = Record<Key,number> & {startMs:number;writes:number};
type Report = {asOfMs:number;complete:boolean;rows:Bucket[];scanned:number;lastRebuildMs:number|null;
  unknownProducts:number;earliestReceiptMs:number|null};
const iso=(ms:number)=>new Date(ms).toISOString().replace('T',' ').slice(0,16);
const time=(ms:number|null)=>ms===null?'Unknown':iso(ms)+' UTC';
const observed = (r:Bucket) => r.observed+r.fileObserved+r.legacy+r.legacyFile;

export function CollectionTrends() {
  const [range,pick]=useState('24h');
  const [key,choose]=useState<Key>('saved');
  const [report,show]=useState<Report|null>();
  useEffect(()=>{
    const controller=new AbortController();
    show(undefined);
    void readInventory<Report>('/api/collection/trends?range='+range,controller.signal)
      .then(r=>{if (!controller.signal.aborted) show(r);})
      .catch(()=>{if (!controller.signal.aborted) show(null);});
    return ()=>controller.abort();
  },[range]);
  const rows=report?.rows??[];
  const present=(r:Bucket)=>r[key]>0 || (['saved','products','fileSaved','importedProducts'].includes(key) ? r.writes>0 : observed(r)>0);
  const gaps=rows.filter(r=>!present(r)).length;
  const peak=Math.max(1,...rows.map(r=>r[key]));
  const label=(r:Bucket)=>iso(r.startMs).slice(0,range==='24h'?16:10);
  const total=rows.reduce((n,r)=>n+r[key],0);
  return <section aria-label="Collection trends">
    <div className="dh-row"><h3>Completed UTC periods</h3>
      <select aria-label="Trend period" value={range} onChange={e=>pick(e.target.value)}>
        <option value="24h">24 hours</option><option value="30d">30 days</option><option value="365d">365 days</option>
      </select>
      <select aria-label="Trend measure" value={key} onChange={e=>choose(e.target.value as Key)}>
        {Object.entries(names).map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </select>
    </div>
    {report===undefined?<p role="status">Reading local history…</p>:!report?<p role="alert">Trend data unavailable.</p>:
      !report.complete?<p role="status">History rebuild incomplete · {num(report.scanned)} rows checked. Resume the offline trend rebuild.</p>:<>
        <p role="status">{gaps===rows.length?'No measured periods':num(total)+' retained across '+num(rows.length-gaps)+' measured periods'} · {gaps} gaps</p>
        <svg viewBox={'0 0 '+rows.length*10+' 100'} width="100%" height="106" preserveAspectRatio="none"
          role="img" aria-label={names[key]+', '+gaps+' gaps. Exact values follow in the table.'}>
          {rows.map((r,i)=>{
            const height=present(r)?Math.max(2,98*r[key]/peak):100;
            return <rect key={r.startMs} x={i*10} y={100-height} width={8} height={height}
              fill={present(r)?'var(--accent)':'var(--text-dim)'} opacity={present(r)?1:.16}>
              <title>{label(r)} · {present(r)?num(r[key]):'No evidence'}</title></rect>;
          })}
        </svg>
        <div className="dh-row" style={{justifyContent:'space-between'}}><time>{label(rows[0]!)}</time>
          <time>{label(rows.at(-1)!)}</time></div>
        <small>Shaded periods have no evidence on this clock. A measured zero requires a recorded run or event on that axis.
          Search counts include scheduled attempts. New products use first receipt, even after an identity is reanchored.</small>
        <details><summary>Inspect UTC periods and gaps</summary><div className="dh-scroll"><table>
          <thead><tr><th>Period start</th><th>{names[key]}</th><th>Committed runs</th></tr></thead>
          <tbody>{[...rows].reverse().map(r=><tr key={r.startMs}><th>{label(r)}</th>
            <td>{present(r)?num(r[key]):'No evidence'}</td><td>{r.writes?num(r.writes):'—'}</td></tr>)}</tbody>
        </table></div></details>
        <small>Measured {time(report.asOfMs)} · earliest retained receipt {time(report.earliestReceiptMs)} ·
          {' '}{num(report.unknownProducts)} products with unknown first receipt · last rebuild {time(report.lastRebuildMs)}</small>
      </>}
  </section>;
}
