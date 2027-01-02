import { PART_CATEGORIES } from '@pc-scout/core';
import { FieldGaps } from './FieldGaps.js';
import { useEffect, useRef, useState } from 'react';
import { readInventory, type ObservedOffer } from '../lib/inventory.js';
import { num } from '../lib/data-health.js';
import { ObservationTimes } from './ObservationTimes.js';

const labels = { verified_active:'Verified active', stale:'Stale', ended:'Ended', removed:'Removed',
  unavailable:'Unavailable', unknown:'Unknown' };
type State = keyof typeof labels;
type Cell = {
  token:string; provider:string; name:string; category:string; title:string; expected:number;
};
type Page = {
  asOfMs:number; total:number; offset:number; selected:number; counts:Record<State,number>;
  scope:'retained'|'unsupported'|'empty'|'unknown'; next:string|null;
  items:{offerId:number;observationId:number;title:string;url:string;listingType:ObservedOffer['data']['listingType'];observedMs:number;state:State;evidence:string}[];
};

export function MatrixCell({cell,close}:{cell:Cell;close:()=>void}) {
  const [fields, showFields] = useState(false);
  const [state,setState] = useState('');
  const [trail,setTrail] = useState<string[]>([]);
  const [page,setPage] = useState<Page>();
  const [error,fail] = useState('');
  const [retry,again] = useState(0);
  const [detail,expand] = useState<number>();
  const heading = useRef<HTMLHeadingElement>(null);
  const cursor = trail.at(-1);
  useEffect(()=>{
    const abort = new AbortController();
    const params = new URLSearchParams({provider:cell.provider,category:cell.category,token:cell.token});
    if (cursor) params.set('cursor',cursor);
    if (state) params.set('state',state);
    setPage(undefined); fail(''); expand(undefined);
    heading.current?.focus();
    void readInventory<Page>('/api/collection/matrix?'+params,abort.signal).then(data=>{
      if (abort.signal.aborted) return;
      if (data.total!==cell.expected) fail('The cell has changed. Refresh measures to continue.');
      else setPage(data);
    }).catch(e=>{
      if (!abort.signal.aborted) fail(String(e).includes('409') ? 'Measurement expired or inventory changed. Refresh measures to continue.'
        : 'The local ledger could not be read. Try again shortly.');
    });
    return ()=>abort.abort();
  },[cell,cursor,state,retry]);
  return <section className="dh-cell" aria-label="Retained listings">
    <div className="dh-row"><h3 ref={heading} tabIndex={-1}>{cell.name} · {cell.title}</h3>
      <button onClick={close}>Back to matrix</button></div>
    {error ? <p role="alert">{error} <button onClick={()=>again(n=>n+1)}>Retry</button></p> :
      !page ? <p role="status">Reading this cell…</p> : <>
        <p>{num(page.total)} retained listings · availability as of {new Date(page.asOfMs).toLocaleString()}</p>
        {page.scope!=='retained' ? <p role="status">{page.scope==='unsupported'
          ? 'This provider does not support this category in its current registration.'
          : page.scope==='empty' ? 'No retained listings. Check provider access and recent runs.'
          : 'No retained listings. Category support is unknown.'}</p> : <>
          {PART_CATEGORIES.some(category => category === cell.category) && <>
            <button aria-expanded={fields} onClick={() => showFields(!fields)}>
              {fields ? 'Hide field gaps' : 'Inspect field gaps'}
            </button>
            {fields && <FieldGaps {...cell} />}
          </>}
          <div className="dh-row" role="group" aria-label="Filter availability">
            <button aria-pressed={!state} onClick={()=>{setState('');setTrail([]);}}>All {num(page.total)}</button>
            {(Object.keys(labels) as State[]).map(k=><button key={k} aria-pressed={state===k}
              onClick={()=>{setState(k);setTrail([]);}}>{labels[k]} {num(page.counts[k])}</button>)}
          </div>
          <p role="status">{page.selected ? num(page.offset+1)+'–'+num(page.offset+page.items.length)+' of '+num(page.selected)
            : 'No records in this state.'} Ended listings do not establish sales.</p>
          {page.items.map(item=><article key={item.offerId}>
            <div><strong>{item.title}</strong><small>#{item.offerId} · {labels[item.state]} · {item.evidence.replaceAll('_',' ')}
              {' · '}Observed {new Date(item.observedMs).toLocaleString()}</small></div>
            <div className="dh-row"><button aria-expanded={detail===item.offerId}
              onClick={()=>expand(detail===item.offerId?undefined:item.offerId)}>Observation times</button>
              {/^https?:\/\//i.test(item.url) && <a href={item.url} rel="noopener noreferrer" target="_blank">Source ↗</a>}</div>
            {detail===item.offerId && <ObservationTimes offer={{...item,data:{listingType:item.listingType}}}/>}
          </article>)}
          <div className="dh-row"><button disabled={!trail.length} onClick={()=>setTrail(t=>t.slice(0,-1))}>Previous page</button>
            <button disabled={!page.next} onClick={()=>setTrail(t=>[...t,page.next!])}>Next page</button></div>
        </>}
      </>}
  </section>;
}
