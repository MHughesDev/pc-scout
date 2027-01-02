import { useEffect, useState } from 'react';
import { num } from '../lib/data-health.js';
import { readInventory } from '../lib/inventory.js';

const views = {
  brand: ['Declared brand', 'Brand claims only. Dated relationships suggest a review and never move counts to a maker.'],
  manufacturer: ['Declared maker', 'Only explicit manufacturer fields count. A brand or title cannot establish a maker.'],
  market: ['Provider market', 'The service region of the provider says nothing about delivery to a buyer.'],
  origin: ['Listing country', 'The location on the listing can differ from the market and the shipping origin.'],
  destination: ['Shipping destination', 'An explicit destination is a claim, not a guarantee. A listing can appear in several destinations.'],
} as const;
type Dimension = keyof typeof views;
type Group = {
  label:string; products:number; listings:number; verified:number; observations:number; invalidDates:number;
  evidence:{id:string;version:number;related:string;source:string;listings:number;observations:number}[];
};
type Report = { groups:Group[]; unknown:Group; totals:Group; asOfMs:number; next:string|null };
type Scope = {
  token?:string; providers:string[]; names:Map<string,string|undefined>; categories:string[];
  selected:string; category:string; label:(id:string)=>string;
};

function GroupRow({group:g,maximum}:{group:Group;maximum:number}) {
  return <tr><th scope="row">{g.label}</th><td>{num(g.products)}</td><td>{num(g.listings)}
    {maximum>0 && <meter aria-label={g.label+' listings'} max={maximum} value={g.listings} />}</td>
    <td>{num(g.verified)}</td><td>{num(g.observations)}</td>
    <td>{num(g.invalidDates)}</td></tr>;
}

function PopulationTable({params,dimension}:{params:string;dimension:Dimension}) {
  const [history, move] = useState<string[]>([]);
  const [report, show] = useState<Report>();
  const [error, fail] = useState('');
  const [retry, repeat] = useState(0);
  const cursor = history.at(-1);
  useEffect(()=>{
    const cancel = new AbortController();
    const {signal} = cancel;
    const query = new URLSearchParams(params);
    if (cursor) query.set('cursor',cursor);
    fail(''); show(undefined);
    void readInventory<Report>('/api/collection/populations?'+query,signal).then(r=>{
      if (!signal.aborted) show(r);
    }).catch(e=>{
      if (!signal.aborted) fail(String(e).includes('409') ? 'Counts expired. Refresh measures.' :
        'Reader busy or unavailable. Try again shortly.');
    });
    return ()=>cancel.abort();
  },[params,cursor,retry]);
  if (error) return <p role="alert">{error} <button onClick={()=>repeat(v=>v+1)}>Retry</button></p>;
  if (!report) return <p role="status">Reading retained observations…</p>;
  const {groups,unknown,totals,next} = report;
  if (!totals.listings && !totals.observations && !totals.invalidDates) return <p>No retained rows match this scope.</p>;
  return <>
    <p role="status">{num(unknown.listings)} of {num(totals.listings)} latest listings have no usable {views[dimension][0].toLowerCase()}.
      {' '}Older records may lack separate declarations. Measured {new Date(report.asOfMs).toLocaleString()}.</p>
    <div className="dh-row">
      <button disabled={!history.length} onClick={()=>move(history.slice(0,-1))}>Previous groups</button>
      <strong>Page {history.length+1}</strong>
      <button disabled={!next} onClick={()=>next && move([...history,next])}>Next groups</button>
    </div>
    <div className="dh-scroll"><table aria-label="Retained populations">
      <thead><tr><th>{views[dimension][0]}</th><th>Products</th><th>Listings</th><th>Verified active</th>
        <th>Dated observations</th><th>Invalid dates</th></tr></thead>
      <tbody><GroupRow group={unknown} maximum={totals.listings} />
        {groups.map(g=><GroupRow key={g.label} group={g} maximum={totals.listings}/>)}</tbody>
      <tfoot><GroupRow group={totals} maximum={0} /></tfoot>
    </table></div>
    {groups.flatMap(g=>g.evidence.map(e=><p key={g.label+e.id}>{g.label} → {e.related} ·
      {' '}{num(e.listings)} listings and {num(e.observations)} observations match a dated relationship.
      {' '}<a href={e.source} target="_blank" rel="noreferrer">{e.id} v{e.version}</a></p>))}
    <small>Unknown and All cover the full selection and repeat on each page. Products count distinct current links per row
      and can overlap. Observations include history under the labels on each date. Dates before 1970 or after the cutoff are excluded.</small>
  </>;
}

export function CoverageDimensions({token,providers,names,categories,selected,category,label}:Scope) {
  const [provider,setProvider] = useState(selected);
  const [part,setPart] = useState(category);
  const [dimension,setDimension] = useState<Dimension>('brand');
  const [open,view] = useState(false);
  const params = new URLSearchParams({token:token??'',dimension});
  if (provider) params.set('provider',provider);
  if (part) params.set('category',part);
  return <section className="dh-matrix" aria-label="Maker and regional coverage">
    <h3>Maker and regional coverage</h3>
    <p>Start from a matrix selection or change the scope below. {views[dimension][1]}</p>
    <div className="dh-row">
      <select aria-label="Group by" value={dimension} onChange={e=>setDimension(e.target.value as Dimension)}>
        {Object.entries(views).map(([key,[name]])=><option key={key} value={key}>{name}</option>)}
      </select>
      <select aria-label="Coverage provider" value={provider} onChange={e=>setProvider(e.target.value)}>
        <option value="">All providers</option>
        {providers.map(id=><option key={id} value={id}>{names.get(id)??id}</option>)}
      </select>
      <select aria-label="Coverage category" value={part} onChange={e=>setPart(e.target.value)}>
        <option value="">All categories</option>
        {categories.map(id=><option key={id} value={id}>{label(id)}</option>)}
      </select>
      {!open && <button disabled={!token} onClick={()=>view(true)}>Show groups</button>}
    </div>
    {!token ? <p>Refresh measures to inspect inventory groups.</p> :
      open && <PopulationTable key={params.toString()} params={params.toString()} dimension={dimension}/>}
  </section>;
}
