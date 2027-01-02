import { catalogFolder, loadCatalog } from '../catalog/store.js';
import { loadHistories } from '../histories/store.js';
import { buildReport } from '../histories/routes.js';
import { loadStorage, storageFolder } from '../storage/store.js';
import { identifiers } from '../storage/identifiers.js';
import { weeklyPages } from '../weekly-index/index.mjs';

export type Source = 'weekly'|'catalog'|'storage'|'identifiers'|'histories';
export const cadence = {
  weekly:'iso-week', catalog:'daily-overwrite', storage:'daily-append',
  identifiers:'daily-overwrite', histories:'model-series',
} as const;
export type Edition = { date:string; cells?:number; absent?:number; revision?:string; status?:string };
export type Manifest = {
  source:Source; editions:Edition[]; incomplete?:boolean; overlapCandidates?:number;
  withheld?:string[]; missingWeeks?:string[]; through?:string; notes?:string[];
};

function weekly(folder:string|null):Manifest {
  const editions:Edition[] = [], missingWeeks:string[] = [], withheld:string[] = [], notes:string[] = [];
  for (const page of weeklyPages({folder,limit:26})) {
    missingWeeks.push(...page.backfill);
    for (const row of page.rows) {
      if (row.reason) notes.push(row.week+' '+row.status);
      if (!row.selected) {withheld.push(row.week); continue;}
      editions.push({date:row.from,cells:row.observations,absent:row.missingDays,revision:row.revision,status:row.status});
    }
  }
  return {source:'weekly',editions,missingWeeks,withheld,notes};
}

/** Consume only validated local editions. A failed loader withholds its own
 * source. No scheduler or verification clock is opened or changed here. */
export function calendarInputs(root:string|null=null, now=Date.now()):Manifest[] {
  const storage = root===null?null:storageFolder(root);
  const loaders:Record<Source,()=>Manifest> = {
    weekly:()=>weekly(root),
    catalog:()=>{
      const local=loadCatalog(root===null?null:catalogFolder(root),now);
      return {source:'catalog',editions:local.days.map(d=>({date:d.date,cells:d.rows.length})),
        incomplete:Boolean(local.omitted||local.ignored)};
    },
    storage:()=>{
      const local=loadStorage(storage);
      const counts=new Map<string,number>();
      for (const row of local.rows) counts.set(row.date,(counts.get(row.date)??0)+1);
      return {source:'storage',editions:local.dates.map(date=>({date,cells:counts.get(date)})),through:local.meta.through};
    },
    identifiers:()=>{
      const local=loadStorage(storage);
      const editions:Edition[]=[];
      const rows=new Map<string,typeof local.rows>();
      for (const item of local.rows) {
        const day=rows.get(item.date)??[];
        day.push(item);
        rows.set(item.date,day);
      }
      for (const [date,items] of rows) {
        const ids=identifiers(storage,date,items)?.coverage;
        if (ids) editions.push({date,cells:ids.identified,absent:ids.matched-ids.identified});
      }
      return {source:'identifiers',editions,through:local.meta.through};
    },
    histories:()=>{
      const local=loadHistories(root,now);
      const totals=new Map<string,number>();
      for (const series of local.series) for (const [d] of series.rows) totals.set(d,(totals.get(d)??0)+1);
      const link=buildReport(root)({}).overlap;
      return {source:'histories',editions:[...totals].map(([date,cells])=>({date,cells})),
        through:local.date,overlapCandidates:link.incomplete?undefined:link.possible};
    },
  };
  return (Object.keys(loaders) as Source[]).map(source=>{
    try {return loaders[source]();}
    catch {return {source,editions:[],incomplete:true,notes:['unreadable manifest']};}
  });
}
