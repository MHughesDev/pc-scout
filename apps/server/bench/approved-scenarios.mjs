// Private operator tool. No HTTP listener. A policy is a quota, never a grant.
// Only the final aggregate is safe to copy out of the private exercise folder.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, writeFileSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runSearch } from '@pc-scout/engine';
import { collectRun } from '../src/inventory/collect.ts';
import { Ledger } from '../src/inventory/ledger.ts';
import { defaultRegistry, ProviderRegistry, withRequestGuard } from '@pc-scout/providers';
import { checkedPolicy } from '@pc-scout/providers/wire-budget';
import { sourceConfiguration } from '../src/sources.ts';

const searches = {
  memory: {mode:'part',q:'DDR5',category:'memory',memoryTypes:['DDR5'],moduleCount:2,
    memoryTotalMinGB:32,memoryTotalMaxGB:32,memoryFormFactors:['DIMM','UDIMM','CUDIMM'],excludeLots:true},
  pc: {mode:'pc',q:'gaming',requireDiscreteGpu:true,requireNVMe:true,requireHDD:true,excludeLots:true},
  auction: {mode:'pc',q:'damaged',conditionGroups:['broken'],excludeLots:false},
};
const ids = Object.keys(searches);
const rights = ['automated_search','retain_history','private_display','comparison','free_quota'];
const label = s=>typeof s==='string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(s);
function check(value) { if (!value) throw new Error('Exercise refused'); }
function exact(value, names) {
  return value && !Array.isArray(value) && typeof value==='object' &&
    Object.keys(value).length===names.length && names.every(k=>Object.hasOwn(value,k));
}
function same(values,allowed) {
  return Array.isArray(values) && values.length===allowed.length && allowed.every(v=>values.includes(v));
}
function privateFile(path) {
  check(isAbsolute(path) && resolve(path)===path && !/^[/\\]{2}/.test(path) && realpathSync(path)===path);
  const info = lstatSync(path), folder = lstatSync(dirname(path));
  check(info.isFile() && info.nlink===1 && process.getuid &&
    [info,folder].every(s=>s.uid===process.getuid() && !(s.mode & 0o077)));
  return info;
}
function read(path) {
  check(privateFile(path).size<=2_000_000);
  return JSON.parse(readFileSync(path,'utf8'));
}
function openRead(path) {
  privateFile(path);
  const db=new DatabaseSync(path,{readOnly:true});
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
  return db;
}
function policyOf(path,now) {
  const db=openRead(path);
  try {
    const row=db.prepare('SELECT policy,clock FROM budget_rules WHERE id=1').get();
    check(row && row.clock<=now);
    return checkedPolicy(JSON.parse(row.policy));
  } finally { db.close(); }
}

function empty(id) {
  return {id,source:null,pages:null,latencyMs:null,requests:null,acceptedIds:null,mismatches:null,
    incompleteCosts:null,verifiedAfterRestart:null,expiredChecks:null,gaps:[]};
}

export function selection(plan,policy,revision,now=Date.now(),registry=defaultRegistry) {
  const scenarios=ids.map(empty);
  if (plan) check(exact(plan,['version','revision','routes']) && plan.version===1 &&
    plan.revision===revision && /^[0-9a-f]{40}$/.test(revision) && exact(plan.routes,ids));
  for (const s of scenarios) {
    const route=plan?.routes[s.id];
    if (!route) { s.gaps.push('no_approved_route'); continue; }
    check(exact(route,['provider','grant','reference','hosts','rights','approvedMs','expiresMs','maxRequests','region']) &&
      [route.provider,route.grant,route.reference].every(label) &&
      Number.isSafeInteger(route.maxRequests) && route.maxRequests>0 && route.maxRequests<=10 &&
      Number.isSafeInteger(route.approvedMs) && Number.isSafeInteger(route.expiresMs));
    const fixed=s.id!=='auction';
    const required=fixed?[...rights,'recurring_fixed']:[...rights,'live_auction'];
    if (!same(route.rights,required) || route.approvedMs>now || route.approvedMs<=0 || route.expiresMs<=now ||
        route.region!=='US') s.gaps.push('permission_scope');
    const provider=registry.get(route.provider);
    if (!provider) { s.gaps.push('unknown_provider'); continue; }
    const d=provider.definition;
    s.source=d.id;
    if (!d.enabled || !d.hasLiveFetch || !['free_open','free_key','free_quota'].includes(d.cost) ||
        d.credentials?.free===false || sourceConfiguration(provider).state!=='ready' ||
        !d.regions.some(r=>r==='US'||r==='*') || !provider.supports(query(s))) s.gaps.push('adapter_unavailable');
    const routes=policy?.routes.filter(r=>r.provider===d.id && r.channels.includes('interactive'));
    if (!routes?.length || !routes.every(r=>r.grant===route.grant) || !same(route.hosts,routes.map(r=>r.host)))
      s.gaps.push('shared_budget_scope');
    if (!s.gaps.length) s.gaps.push('not_exercised');
  }
  return {version:1,revision,status:'hold',accepted:false,live:false,scenarios};
}
function query({id,source}) {
  return {...searches[id],listingTypes:[id==='auction'?'auction':'fixed'],regions:['US'],currency:'USD',
    includeProviders:[source],limit:20,perProviderLimit:20,budgetMs:15_000,groupDuplicates:true};
}

export function attemptGuard(route,now,ready) {
  let used=0;
  return ()=>{
    const at=now();
    check(at>=route.approvedMs && at<route.expiresMs && used<route.maxRequests && ready());
    used++;
  };
}

function unchanged(policy) {
  return JSON.stringify(policyOf(process.env.PC_SCOUT_BUDGET_DB,Date.now()))===JSON.stringify(policy);
}

// Use an exact one-provider registry even if a planner predicate changes.
// Every retry and policy or credential request uses both the exercise
// ceiling and the normal shared authority at final dispatch.
async function collect(ledger,s,route,policy) {
  const provider=defaultRegistry.get(s.source);
  const guard=attemptGuard(route,Date.now,()=>unchanged(policy) && sourceConfiguration(provider).state==='ready');
  const startedMs=Date.now(), runId=randomUUID();
  let filters=query(s);
  if (s.id==='memory') {
    filters=ledger.saved.save({name:'Private DDR5 exercise',query:filters,enabled:false,intervalMinutes:60}).query;
  }
  const record=collectRun(ledger,{id:runId,kind:filters.mode,mode:'live',startedMs},
    ()=>s.gaps.push('retention_failed'));
  let rows,retained;
  s.gaps=[];
  const stats=await withRequestGuard(guard,()=>runSearch({
    query:filters,searchId:runId,registry:new ProviderRegistry([provider]),maxConcurrent:1,budgetMs:filters.budgetMs,
    onEvent(event) {
      if (event.type==='results.snapshot') rows=event.rows;
      const saved=record(event);
      if (saved) retained=saved;
    },
  }),undefined,undefined,'interactive');
  const result=stats.byProvider.find(p=>p.providerId===s.source);
  s.pages=result?.pages??null;
  s.latencyMs=stats.durationMs;
  s.requests=result?.quality?.requests??null;
  if (!result || result.state!=='done' || result.truncated || !result.pages) s.gaps.push('incomplete_source');
  if (!s.requests || s.requests>route.maxRequests || result?.quality?.cacheHits || !result?.quality?.successfulRequests)
    s.gaps.push('no_verified_network_response');
  if (!retained || retained.status==='failed' || retained.rejected) s.gaps.push('incomplete_retention');
  const groups=(rows??[]).map(row=>('sources' in row?row.sources:[row]).map(l=>{
    check(l.provider.id===s.source);
    return l.externalId;
  }));
  const accepted=groups.flat();
  s.acceptedIds=new Set(accepted).size;
  if (!s.acceptedIds) s.gaps.push('zero_matches');
  if (s.acceptedIds!==accepted.length) s.gaps.push('duplicate_ids');
  if (Date.now()>=route.expiresMs) s.gaps.push('permission_expired');
  return {runId,groups};
}

async function capture(folder,report,plan,policy) {
  const file=join(folder,'exercise.sqlite');
  for (const suffix of ['','-wal','-shm','-journal']) check(!lstatSync(file+suffix,{throwIfNoEntry:false}));
  const output=openSync(join(folder,'capture.json'),'wx',0o600);
  const history={revision:plan.revision,generatedMs:null,runs:{}};
  try {
    closeSync(openSync(file,'wx',0o600));
    const ledger=new Ledger(file,new Set(report.scenarios.map(s=>s.source)));
    try {
      for (const s of report.scenarios) {
        const run=await collect(ledger,s,plan.routes[s.id],policy);
        report.live ||= s.requests>0;
        history.runs[s.id]={...run,source:s.source,pages:s.pages,requests:s.requests,latencyMs:s.latencyMs,gaps:[...s.gaps]};
        s.gaps.push('independent_review_required');
      }
    } finally { ledger.close(); }
    history.generatedMs=Date.now();
    writeFileSync(output,JSON.stringify(history));
  } finally { closeSync(output); }
}

async function main(args) {
  const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:dirname(fileURLToPath(import.meta.url)),encoding:'utf8'}).trim();
  const [action,input]=args;
  if (!action) return selection(null,null,revision);
  check(args.length===2 && ['--preflight','--run-approved'].includes(action));
  const plan=read(input);
  const now=Date.now();
  const policy=process.env.PC_SCOUT_BUDGET_DB ? policyOf(process.env.PC_SCOUT_BUDGET_DB,now) : null;
  const report=selection(plan,policy,revision,now);
  if (action==='--run-approved') {
    if (report.scenarios.some(s=>s.gaps.join()!=='not_exercised')) return report;
    check(process.env.PC_SCOUT_MODE==='live' && !process.env.PC_SCOUT_DB && !process.env.PC_SCOUT_ARCHIVE_WITNESS);
    const dirty=execFileSync('git',['status','--porcelain'],{cwd:dirname(fileURLToPath(import.meta.url)),encoding:'utf8'});
    check(!dirty);
    await capture(dirname(input),report,plan,policy);
  }
  return report;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const report=await main(process.argv.slice(2));
    console.log(JSON.stringify(report));
    process.exitCode=report.accepted?0:1;
  } catch {
    console.error('Exercise refused. Check private inputs, revision, route permissions and shared quota authority.');
    process.exitCode=2;
  }
}
