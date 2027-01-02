import type { DatabaseSync } from 'node:sqlite';
import { hardwareFields, PART_CATEGORIES, type FreshnessPolicy } from '@pc-scout/core';
import { prices } from '../valuation/inputs.js';
import { comparable, readEvidence, storedLifecycle } from './freshness.js';
import { conflicts, identityOf, type Snapshot } from './identity.js';
import { timeline } from './timeline.js';

const fixed=['ask','bid','buy_now','availability'];
const codes=new Set(['operator_linked','operator_removed','operator_evidence_changed','origin_removed',
  'checked_gtin','manufacturer_mpn','unconfirmed_alias','variant_conflict','identity_changed',
  'conflicting_aliases','conflicting_identifiers','invalid_gtin','insufficient_evidence','origin_evidence_changed']);
const label=(input:unknown)=>typeof input==='string' && /^[a-z0-9_.-]{1,100}$/i.test(input)?input:null;
const fields=(data:Snapshot)=>data.category && PART_CATEGORIES.includes(data.category)?hardwareFields(data.category):{};
function claim(data:Snapshot, name:string) {
  if (name==='availability') {
    const valid=['active','unavailable','removed','discontinued'].includes(data.availability??'');
    return {value:valid?data.availability:null,source:'stock_signal',confidence:null,
      status:valid?'reported':data.availability?'withheld':'unknown'};
  }
  if (name==='ask'||name==='bid'||name==='buy_now') {
    const price=prices(data)[name];
    const value=price && price.amount>0 && Number.isFinite(price.amount) && /^[A-Z]{3}$/.test(price.currency)
      ? price.amount+' '+price.currency : null;
    return {value,status:value!==null?'reported':'unknown',source:'native_amount',confidence:null};
  }
  const spec=data.specs?.kind==='part'?data.specs:undefined;
  const schema=fields(data);
  const rule=Object.hasOwn(schema,name)?schema[name]:undefined;
  const value=spec?.attributes?.[name];
  const conflict=spec?.attributeConflicts?.includes(name);
  const evidence=data.provenance?.[name];
  const source=evidence && ['structured','title','description','inferred'].includes(evidence.source)?evidence.source:null;
  const confidence=source && evidence && Number.isFinite(evidence.confidence) && evidence.confidence>=0 &&
    evidence.confidence<=1 ? evidence.confidence:null;
  // Never return free-form provider text, identifiers, query strings or raw payloads.
  const allowed = rule && (typeof value==='number' && Number.isFinite(value) || typeof value==='boolean' ||
    typeof value==='string' && rule.options?.includes(value));
  return {value:!conflict && allowed?value:null,source,confidence,unit:rule?.unit??null,
    status:conflict?'conflict':value==null?'unknown':!allowed?'withheld':source?'parsed':'unattributed'};
}

export function evidenceTrace(db:DatabaseSync,policy:FreshnessPolicy,offer:number,observation:number,
  field:string,now=Date.now()) {
  db.exec('BEGIN');
  try {
    const rows=db.prepare(`SELECT o.provider,o.latest,s.id,s.observed_ms,s.snapshot,r.parser_version,e.saved_ms,e.origin,
      ${readEvidence} FROM observations s JOIN offers o ON o.id=s.offer_id JOIN runs r ON r.id=s.run_id
      LEFT JOIN collection_events e ON e.run_id=r.id
      LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
      LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider
      WHERE s.offer_id=? ORDER BY s.observed_ms DESC,s.id DESC LIMIT 13`).all(offer);
    if (!rows[0]) return {error:'unavailable'} as const;
    if (rows[0].latest!==observation || rows[0].id!==observation) return {error:'changed'} as const;
    const latest=JSON.parse(String(rows[0].snapshot)) as Snapshot;
    const schema=fields(latest);
    if (!fixed.includes(field) && !Object.hasOwn(schema,field)) return {error:'unsupported'} as const;
    const options=[...fixed,...Object.keys(schema).sort()].slice(0,64);
    const points=[];
    let boundary=rows.length>12?'limit':null;
    for (const row of rows.slice(0,12)) {
      const data=JSON.parse(String(row.snapshot)) as Snapshot;
      if (points.length && (!data.specs || !latest.specs || !comparable(latest,data) ||
          conflicts(identityOf(latest),identityOf(data)))) { boundary='changed_identity_or_terms';break; }
      const life=storedLifecycle(data,row,Number(row.observed_ms),now,policy);
      const at=Number(row.observed_ms);
      points.push({id:Number(row.id),observedMs:at>=0 && at<=now?at:null,
        savedMs:row.saved_ms==null||Number(row.saved_ms)>now?null:Number(row.saved_ms),
        origin:['file','schedule','search'].includes(String(row.origin))?row.origin:null,
        parser:Number(row.parser_version),hardwareRevision:data.specs?.kind==='part'?label(data.specs.attributeVersion):null,
        state:life.state,evidence:life.evidence,claim:claim(data,field)});
    }
    const decisions=db.prepare(`SELECT id,reason,product_id,observation_id,decided_ms,active,
      json_extract(evidence,'$.correction.previous') previous FROM product_decisions
      WHERE offer_id=? ORDER BY id DESC LIMIT 9`).all(offer);
    const report={offer,observation,provider:label(rows[0].provider),asOfMs:now,field,options,
      region:/^[A-Z]{2}$/.test(latest.region??'')?latest.region:null,
      points,boundary,clocks:timeline(db,offer,now,policy,32),moreDecisions:decisions.length>8,
      decisions:decisions.slice(0,8).map(r=>({id:Number(r.id),active:Boolean(r.active),at:Number(r.decided_ms),
        reason:codes.has(String(r.reason))?String(r.reason):'review',product:r.product_id==null?null:Number(r.product_id),
        observation:Number(r.observation_id),previous:Number.isSafeInteger(r.previous)?Number(r.previous):null}))};
    if (Buffer.byteLength(JSON.stringify(report))>16384) return {error:'withheld'} as const;
    return report;
  } finally {db.exec('ROLLBACK');}
}
