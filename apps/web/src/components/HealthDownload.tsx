import { useEffect, useRef, useState } from 'react';
import type { DataHealth } from '@pc-scout/core';

export function HealthDownload({data,provider,category}: {data:DataHealth;provider?:string;category?:string}) {
  const token=(data as DataHealth & {matrixToken?:string|null}).matrixToken;
  const scope=provider?'matrix':'summary';
  const pending=useRef<AbortController>();
  const [busy,setBusy]=useState(false);
  const [message,show]=useState('');
  useEffect(()=>{
    setBusy(false);show('');
    return ()=>pending.current?.abort();
  },[token,provider,category]);
  async function download(format:'csv'|'json') {
    pending.current?.abort();
    const request=new AbortController();
    pending.current=request;
    setBusy(true);show('');
    try {
      const response=await fetch('/api/collection/health/export',{method:'POST',cache:'no-store',signal:request.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({scope,token,provider,category:category||undefined,format})});
      if(!response.ok) throw Error();
      const blob=await response.blob();
      if(request.signal.aborted) return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download='health-'+scope+'-'+data.asOfMs+'.'+format;
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      show('Private download prepared.');
    } catch {
      show(request.signal.aborted?'Download cancelled.':'Snapshot unavailable or changed. Refresh measures and retry.');
    } finally { if(pending.current===request) setBusy(false); }
  }
  return <div className="dh-row">
    <small>{provider ? 'Export '+provider+' · '+(category||'all categories') :
      'Private summary · Aggregate counts only. Storage has its own sampling time.'}</small>
    {(['json','csv'] as const).map(f=><button type="button" key={f} disabled={!token||busy}
      aria-label={'Download '+scope+' '+f.toUpperCase()} onClick={()=>download(f)}>{f.toUpperCase()}</button>)}
    {busy && <button type="button" onClick={()=>pending.current?.abort()}>Cancel download</button>}
    {message && <small role="status">{message}</small>}
  </div>;
}
