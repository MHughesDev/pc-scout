import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { Matrix } from './matrix.js';
import { createHash } from 'node:crypto';
import { PART_CATEGORIES, type DataHealth } from '@pc-scout/core';

const version = 'pc-scout.health.v1';
export type Selection = { scope:'summary'|'matrix'; provider?:string; category?:string };
const label = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const categories = [...PART_CATEGORIES, 'pc','unknown'];
type Metric = {metric:string; dimension:string; key:string; unit:string; value:number|null};
const row = (metric:string,value:number|null,unit='count',dimension='',key=''):Metric =>
  ({metric,dimension,key,unit,value});
function* numbers(prefix:string, obj:object, dimension='', key=''): Generator<Metric> {
  for (const [name, value] of Object.entries(obj).sort(([a],[b])=>a<b?-1:a>b?1:0)) {
    if (!label.test(name) || (value!==null && typeof value!=='number')) continue;
    const unit = name.endsWith('Ms') ? 'ms' : /bytes|allocated/i.test(name) ? 'bytes' :
      ['precision','recall'].includes(name) ? 'fraction' : 'count';
    yield row(prefix+'.'+name,value,unit,dimension,key);
  }
}

// Deliberately select numeric populations. Never flatten an arbitrary provider response,
// a trial report, raw identity evidence, correction examples or a seller dimension.
function* metrics(h:DataHealth, s:Selection):Generator<Metric> {
  const providers = [...h.providers].sort((a,b)=>a.provider<b.provider?-1:a.provider>b.provider?1:0);
  if (s.scope==='matrix') {
    for (const p of providers) {
      if (s.provider && p.provider!==s.provider) continue;
      for (const c of categories) if (!s.category || c===s.category) {
        yield row('matrix.listings',p.categories[c]??0,'listings',p.provider,c);
      }
    }
    return;
  }
  const { products,listings,observations,linked,priced,competing,recent,pastHour,pastDay,
    uniqueSellers,sellerListings,directStores,successfulRequests,measuredRequests,databaseBytes,
    freeBytes,savedHour,savedDay,due,overdueMs }=h;
  yield* numbers('retained',{ products,listings,observations,linked,priced,competing,recent,pastHour,pastDay,
    uniqueSellers,sellerListings,directStores,successfulRequests,measuredRequests,databaseBytes,
    freeBytes,savedHour,savedDay,due,overdueMs });
  for (const name of ['imported','lifecycle','ages','confidence','merchants','jobs','scheduled'] as const) {
    yield* numbers(name,h[name]);
  }
  yield* numbers('links.observed',h.linkQuality.observed);
  for(const [revision,m] of Object.entries(h.linkQuality.versions)) yield* numbers('links.parser',m,revision);
  // An offline classifier trial is never a measurement of the operator's inventory.
  for(const population of ['field','synthetic'] as const) {
    const trial=h.linkQuality[population];
    yield row('evaluation.'+population+'.available',trial?1:0,'boolean');
    for (const [i,g] of (trial?.groups??[]).entries()) {
      for (const direction of ['forward','reversed'] as const)
        yield* numbers('evaluation.'+population+'.'+direction,g[direction],label.test(g.label)?g.label:String(i),trial!.revision);
    }
  }
  for (const p of providers) {
    yield* numbers('provider',p,p.provider);
    yield* numbers('compliance',p.verification,p.provider);
    yield* numbers('excluded',p.verification.excluded,p.provider);
    yield* numbers('targets',p.verification.targets,p.provider);
    if (p.ageBreakdown) {
      yield* numbers('age.sample',p.ageBreakdown,p.provider);
      for (const [key,v] of Object.entries(p.ageBreakdown.clocks)) yield* numbers('age',v,p.provider,key);
    }
  }
  for (const {category,listings,counts} of h.fields) {
    yield row('category.listings',listings,'listings',category);
    for(const [key,n] of Object.entries(counts)) yield row('fields.present',n,'listings',category,key);
  }
  for (const [region,n] of h.regions) yield row('region.listings',n,'listings',region);
  for (const d of h.days) yield* numbers('day',d,d.date);
  for (const b of h.storage) yield row('database.sample',b.bytes,'bytes',String(b.ms));
  const jobs=h.jobOutcomes;
  yield row("outcomes.available",jobs?1:0,"boolean");
  if (jobs) yield* numbers('outcomes',jobs);
  if (h.footprint) {
    yield row('storage.available',h.footprint.available,'bytes');
    for (const [key,v] of Object.entries(h.footprint.classes)) yield* numbers('storage',v,key,v.state);
  }
}

export function prepare(h:DataHealth, selection:Selection) {
  if (!['summary','matrix'].includes(selection.scope) ||
      (selection.scope==='summary' && (selection.provider || selection.category)) ||
      (selection.provider && (!label.test(selection.provider) || !h.providers.some(p=>p.provider===selection.provider))) ||
      (selection.category && !categories.includes(selection.category))) throw Error('Unsupported selection');
  const mixedTime=selection.scope==='summary' && !!h.footprint && h.footprint.sampledMs!==h.asOfMs;
  const metadata={version,asOfMs:h.asOfMs,storageMs:selection.scope==='summary'?h.footprint?.sampledMs??null:null,
    mixedTime,scope:selection.scope,provider:selection.provider??'',category:selection.category??'',
    excluded:'free_text.sellers.raw_ids.examples.external_editions.separate_drilldowns'};
  let omitted=0,count=0;
  const digest=createHash('sha256').update(JSON.stringify(metadata));
  function* selected(){
    for (const m of metrics(h,selection)) {
      if ((m.dimension && !label.test(m.dimension)) || (m.key && !label.test(m.key)) ||
          (m.value!==null && !Number.isFinite(m.value))) { omitted++; continue; }
      yield m;
    }
  }
  for (const m of selected()) {
    if (++count>50000) throw Error('Narrow the selection');
    digest.update(JSON.stringify(m)+'\n');
  }
  const manifest={...metadata,count,omitted,revision:digest.update(String(omitted)).digest('hex')};
  return {manifest,selected};
}

export function* encode(report:ReturnType<typeof prepare>,format:'json'|'csv',signal?:AbortSignal) {
  const {manifest:m,selected}=report;
  const fields=['metric','dimension','key','unit','value'];
  if (signal?.aborted) return;
  yield format==='csv' ? [...Object.keys(m),...fields].join(',')+'\r\n'
    : '{"manifest":'+JSON.stringify(m)+',"metrics":[';
  let n=0;
  // All string cells are allowlisted tokens. Prefix every revision to preserve leading zeroes in spreadsheets.
  const prefix=Object.values({...m,revision:'sha256.'+m.revision}).join(',')+',';
  for (const item of selected()) {
    if (signal?.aborted) return;
    yield format==='csv' ? prefix+Object.values(item).join(',')+'\r\n'
      : (n?',':'')+JSON.stringify(item);
    n++;
  }
  if (format==='csv' && !n) yield prefix+'manifest.empty,,,,\r\n';
  if (format==='json') yield ']}\n';
}

export function registerHealthExport(app:FastifyInstance, matrix:Matrix) {
  const reports=new Map<string,DataHealth>();
  app.post<{Body:Selection & {token:string;format:'csv'|'json'}}>('/api/collection/health/export',{
    bodyLimit:1024,
    schema:{body:{type:'object',additionalProperties:false,required:['token','format','scope'],properties:{
      token:{type:'string',pattern:'^[0-9a-f-]{36}$'},format:{enum:['json','csv']},
      scope:{enum:['summary','matrix']},provider:{type:'string',minLength:1,maxLength:96},
      category:{type:'string',minLength:1,maxLength:64},
    }}},
  },async (req,reply)=>{
    reply.header('Cache-Control','private, no-store');
    const {token,format,...selection}=req.body;
    const report=reports.get(token);
    if (!report || !matrix.current(token)) return reply.code(409).send({error:'Refresh measures before exporting'});
    let prepared;
    try { prepared=prepare(report,selection); }
    catch { return reply.code(400).send({error:'Choose a smaller supported population'}); }
    const abort=new AbortController();
    const stream=Readable.from(encode(prepared,format,abort.signal),{objectMode:false,highWaterMark:16384});
    reply.raw.once('close',()=>{abort.abort();stream.destroy();});
    reply.header('Content-Disposition','attachment; filename="health-'+selection.scope+'.'+format+'"');
    return reply.type(format==='csv'?'text/csv; charset=utf-8':'application/json').send(stream);
  });
  app.addHook('onClose',async()=>reports.clear());
  return <T extends DataHealth>(h:T)=>{
    const token=(h as DataHealth & {matrixToken?:string|null}).matrixToken;
    if (token && h.providers.length<=512 && h.fields.length<=64) {
      if (reports.size>=4) reports.delete(reports.keys().next().value!);
      reports.set(token,h);
    }
    return h;
  };
}
