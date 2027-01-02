import { weekOf } from '../release.mjs';
import { cadence, calendarInputs, type Manifest } from './manifest.js';
export { calendarInputs, cadence };
export type { Manifest, Source } from './manifest.js';

const day=86_400_000;
const utc=(time:number)=>new Date(time).toISOString().slice(0,10);
const date=(value:string)=>{
  const ms=Date.parse(value);
  if (!Number.isFinite(ms) || utc(ms)!==value) throw Error('Expected UTC calendar date');
  return ms;
};
type Classification='missing_edition'|'absent_cell'|'unpublished'|'unknown'|'revision'|'overwritten'|'outside_window';
export interface Interval {
  from:string; through:string; kind:Classification; reason:string;
  candidate:boolean; week?:string; cells?:number;
}

/** A candidate is a reason to inspect a permitted manifest. It is never
 * approval to issue a request or proof of remote recoverability. */
export function classify(manifest:Manifest, asOfMs:number) {
  const {source,editions,missingWeeks=[],withheld=[]}=manifest;
  if (!Object.hasOwn(cadence,source) || !Number.isSafeInteger(asOfMs) || asOfMs<0 || asOfMs>8.64e15)
    throw Error('Invalid source or cutoff');
  const today=Math.floor(asOfMs/day)*day;
  const weekly=source==='weekly', step=weekly?7*day:day;
  const intervals:Interval[]=[];
  const add=(from:number,through:number,kind:Classification,reason:string,extra:Partial<Interval>={})=>{
    intervals.push({from:utc(from),through:utc(through),kind,reason,candidate:false,...extra});
  };
  const ordered=[...editions].sort((a,b)=>a.date.localeCompare(b.date));
  const map=new Map(ordered.map(e=>[date(e.date),e]));
  const first=ordered[0], last=ordered.at(-1);
  const start=first?date(first.date):today;
  const end=last?date(last.date):today;
  const conflict=new Set(withheld);
  const indexed=new Set(missingWeeks);
  const invalid=map.size!==ordered.length || (end-start)/step>20000 || end>today ||
    (weekly && ordered.some(e=>new Date(e.date).getUTCDay()!==1 || date(e.date)+6*day>today));
  const incomplete=Boolean(manifest.incomplete||invalid||!first);
  if (incomplete) {
    add(start,Math.max(end,today),'unknown',invalid?'inconsistent_dates':'missing_or_incomplete_manifest');
  } else {
    for (let at=start;at<=end;at+=step) {
      const item=map.get(at);
      if (item) {
        if (item.absent) add(at,at+step-day,'absent_cell','edition_already_present',{cells:item.absent});
        if (item.status==='revised') add(at,at+step-day,'revision','newer_local_revision');
        continue;
      }
      if (weekly) {
        const week=weekOf(at);
        if (!indexed.has(week) || conflict.has(week)) add(at,at+6*day,'unknown','index_or_revision_needs_review',{week});
        else if (week<'2026-W41' || (end-at)/step>=26)
          add(at,at+6*day,'outside_window','outside_automatic_catch_up',{week});
        else add(at,at+6*day,'missing_edition','indexed_internal_gap_check_manifest',{week,candidate:true});
      } else if (source==='catalog'||source==='identifiers') {
        add(at,at,'overwritten','publisher_replaces_daily_file');
      } else {
        // A complete history with no accepted items on a date is not
        // evidence of an omitted edition. Never retry it as a whole release.
        add(at,at,'unknown',source==='storage'?'no_rows_in_sealed_prefix':'no_observed_group_prices');
      }
    }
    const next=end+step;
    const pending=weekly ? today-((new Date(today).getUTCDay()+6)%7)*day : today;
    if (next<pending) add(next,pending-day,'unknown','no_newer_manifest');
    if (source==='identifiers' && manifest.through===utc(today) && end<today) {
      add(today,today,'missing_edition','same_day_storage_available_check_identifier_feed',{candidate:true});
    } else if (next<=today) add(pending,today,'unpublished','current_interval_not_confirmed');
  }
  return {source,cadence:cadence[source],incomplete,first:first?.date??null,last:last?.date??null,
    editions:ordered.length,cells:incomplete?null:ordered.reduce((n,e)=>n+(e.cells??0),0),
    notes:manifest.notes??[],overlapCandidates:manifest.overlapCandidates??null,intervals,
    candidates:intervals.filter(i=>i.candidate)};
}

export function calendar(root:string|null=null,asOfMs=Date.now()) {
  const sources=calendarInputs(root,asOfMs).map(input=>classify(input,asOfMs));
  return {version:1,asOfMs,requests:0,sources,candidates:sources.flatMap(s=>
    s.candidates.map(item=>({source:s.source,...item})))};
}
