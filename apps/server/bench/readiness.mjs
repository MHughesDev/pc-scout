// Offline review of private aggregate receipts. No host access, publication or live requests.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { registry, diversity } from './retained-growth.mjs';
import { resolve } from 'node:path';

const version='pc-scout.readiness.v1';
const day=86_400_000;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const measured=n=>Number.isFinite(n)&&n>=0;
const hex=(value,n)=>typeof value==='string' && value.length===n && /^[a-f0-9]+$/.test(value);
const object=o=>!!o && typeof o==='object' && !Array.isArray(o);
const hash=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex');

export const requirements={
  privateRehearsal:['PC-102','release','offline','Rerun the clean offline rehearsal and rollback at the pinned revision.'],
  syntheticCapacity:['PC-150','infrastructure','benchmark','Rerun the staged mixed workload including verified restore at the full target.'],
  privateRecovery:['PC-152','infrastructure','recovery','Review a private recovery drill on an approved separate volume against prior time and loss budgets.'],
  incidents:['PC-162','measurement','monitor','Review aged evidence, unknown windows and outstanding incidents on the commissioned profile.'],
  liveShopping:['PC-168','acquisition','comparison','Verify current US route grants and reconcile all three authorized live exercises.'],
  sustainedVolume:['PC-169','operations','collection','Measure 30 consecutive UTC days with frozen boundaries, budgets and organic additions.'],
  redistribution:['PC-170','release','redistribution','Reconcile the exact allowlist, source rights and attribution against the approved artifact.'],
  fullBenchmark:['PC-80','acquisition','benchmark','Reconcile a permitted complete benchmark archive and record exclusions.'],
  identityPrecision:['PC-131','catalog','evaluation','Obtain independent blinded labels and review errors against predeclared minimum support and precision.'],
  payments:['PC-133','valuation','settlement','Match authorized independent payment receipts to retained settlements and review reversals.'],
  host:['commissioning','operations','commission','Obtain a separate host approval, duration, rollback owner and measured operating costs.'],
};

function validWindow(entry,now) {
  return positive(entry?.observedMs) && positive(entry?.expiresMs) && entry.observedMs<=now &&
    now<entry.expiresMs && now-entry.observedMs<30*day;
}

// An external reviewer must verify the truth of each input, issuer, timestamp and grant.
// A digest only pins the supplied bytes. This tool does not authenticate a human reviewer.
export function validateReceipt(entry, context, key) {
  const [task,workstream,purpose]=requirements[key];
  if (!object(entry)) return 'missing';
  if (!hex(context.revision,40) || entry.revision!==context.revision || !context.clean) return 'revision';
  if (!validWindow(entry,context.now)) return 'expired_or_future';
  if (!hex(context.scope,64) || entry.scope!==context.scope || entry.task!==task ||
      entry.workstream!==workstream || entry.purpose!==purpose) return 'wrong_scope';
  if (!hex(entry.grant,64) || !hex(entry.reviewer,64) || !hex(entry.producer,64) ||
      entry.reviewer===entry.producer || entry.approved!==true) return 'permission_or_independence';
  if (!object(entry.report) || hash(entry.report)!==entry.digest) return 'summary_changed';
  return null;
}

export function checkout() {
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']}).trim();
  if (resolve(git(['rev-parse','--show-toplevel']))!==resolve(root)) throw Error();
  const revision=git(['rev-parse','HEAD']);
  return {revision,clean:hex(revision,40)&&!git(['status','--porcelain','--untracked-files=normal'])};
}

function evidence(file) {
  if (!file) return {};
  const stat=lstatSync(file);
  if (!stat.isFile() || stat.size>16_000_000 || (process.platform!=='win32' && (stat.mode&0o077))) throw Error();
  const parsed=JSON.parse(readFileSync(file,'utf8'));
  if (parsed?.version!==version || !hex(parsed.scope,64) || !object(parsed.receipts)) throw Error();
  return parsed;
}

function checkSources(report) {
  const routes=registry(report.sources);
  const purpose={stock:'verified_active',reference:'published',settlement:'payment_verified'};
  const unit={stock:'listings',reference:'reference_rows',settlement:'settled_sales'};
  const units=['products','listings','observations','reference_rows','settled_sales'];
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const previous=new Map();
  for (const d of report.days) {
    if (!Array.isArray(d.flows)||!Array.isArray(d.checks)||d.checks.length!==routes.size) return false;
    const checks=new Map(d.checks.map(c=>[c.source,c]));
    if (checks.size!==routes.size||d.checks.reduce((n,c)=>n+c.requests,0)!==d.requests) return false;
    for(const [id,r] of routes) {
      const c=checks.get(id);
      if (!c || !count(c.usable) || !count(c.requests) || c.qualifies!==(c.result===purpose[r.purpose])) return false;
      const retained=d.flows.filter(f=>f.source===id && f.unit===unit[r.purpose]).reduce((n,f)=>n+f.after,0);
      if (c.qualifies ? !c.requests || !c.usable || c.usable>retained : c.usable!==0) return false;
    }
    const seen=new Set();
    for (const f of d.flows) {
      const id=JSON.stringify([f.source,f.unit,f.category]);
      const r=routes.get(f.source);
      if (!r || f.region!==r.region || f.purpose!==r.purpose || !units.includes(f.unit) ||
          seen.has(id) || (previous.has(id)&&previous.get(id)!==f.before) ||
          ![f.incoming,f.before,f.after,f.organic,f.backfill,f.revisions,f.duplicates,f.erasures].every(count) ||
          f.losses!==0 || f.net!==f.after-f.before || f.net!==f.organic+f.backfill-f.erasures ||
          f.incoming!==f.organic+f.backfill+f.revisions+f.duplicates ||
          (f.organic && !checks.get(f.source).qualifies)) return false;
      previous.set(id,f.after);
      seen.add(id);
    }
    for(const [id,value] of previous) if(value&&!seen.has(id)) return false;
    for (const k of units) {
      const rows=d.flows.filter(f=>f.unit===k);
      for (const name of ['organic','backfill','revisions','duplicates','erasures','before','after']) {
        const total=name==='before'||name==='after'?d[name][k]:d.totals[k][name];
        if (rows.reduce((n,f)=>n+f[name],0)!==total) return false;
      }
    }
  }
  const computed=diversity(routes,report.days);
  return isDeepStrictEqual(computed,report.diversity) &&
    computed.recurringByMarket.some(m=>m.purpose==='stock' && m.region==='US' && positive(m.source));
}

function checkTrial(report) {
  const {budget:b,totals,diversity:d}=report;
  if (report.version!=='pc-scout.growth.v1'||report.status!=='review'||report.collectionEnabled!==false||
      report.endMs-report.startMs!==30*day||!positive(report.startMs)||report.startMs%day!==0||
      report.measuredDays!==30||report.gapDays!==0||report.daysMeetingTarget!==30||
      !positive(report.target?.organic)||!b?.completeBudget||!positive(b.maxRequests)||!positive(b.maxBytes)||
      !positive(b.knownRequests)||!positive(b.peakBytes)||b.knownRequests>b.maxRequests||b.peakBytes>b.maxBytes||
      !positive(d?.recurring?.publisher)||!positive(d?.recurring?.operator)||!positive(d?.recurring?.provider)||
      !Array.isArray(report.days)||report.days.length!==30) return false;
  if (!report.days.every((r,i)=>r.measured===true&&r.date===new Date(report.startMs+i*day).toISOString().slice(0,10))) return false;
  const days=report.days;
  if (!days.every(d=>d.met===true && d.totals[report.target.unit].organic>=report.target.organic &&
      Number.isSafeInteger(d.requests) && d.requests>=0 && positive(d.peakBytes)) ||
      days.reduce((n,d)=>n+d.requests,0)!==b.knownRequests || Math.max(...days.map(d=>d.peakBytes))!==b.peakBytes) return false;
  return ['products','listings','observations','reference_rows','settled_sales'].every(unit=>{
    const r=totals?.[unit];
    const keys=['organic','backfill','revisions','duplicates','erasures','losses'];
    return r && r.losses===0 &&
      days.every((d,i)=>{
        const v=d.totals[unit];
        return Number.isSafeInteger(d.before[unit]) && d.before[unit]>=0 &&
          Number.isSafeInteger(d.after[unit]) && d.after[unit]>=0 &&
          (!i || days[i-1].after[unit]===d.before[unit]) &&
          keys.every(k=>Number.isSafeInteger(v[k])&&v[k]>=0) &&
          v.net===d.after[unit]-d.before[unit] && v.net===v.organic+v.backfill-v.erasures-v.losses;
      }) && keys.every(k=>Number.isSafeInteger(r[k]) && r[k]===days.reduce((n,d)=>n+d.totals[unit][k],0))
      && r.net===r.organic+r.backfill-r.erasures;
  }) && totals.observations.organic>0 && checkSources(report);
}

function checkReport(key,r,context) {
  switch(key) {
    case 'privateRehearsal': {
      const expected=new Set([390,1280].flatMap(w=>['ddr5','gaming','auction','closing'].map(s=>s+'-'+w)));
      return r.format===1 && r.revision===context.revision && r.scope==='full' && r.ok===true &&
        r.pinMatched===true && r.mode==='fixtures' && r.deployment==='hold' && r.externalNodeSocketAttempts===0 &&
        r.recovery?.rollback==='passed' && r.browser==='passed' && r.health?.discrepant===0 && positive(r.health.matched) && r.health.bundles===true &&
        r.tests?.tests===r.tests?.pass && positive(r.tests?.tests) && r.tests.fail===0 && r.tests.skipped===0 && r.tests.cancelled===0 && r.tests.todo===0 &&
        r.journeys?.synthetic===true && r.journeys.idDifferences===0 &&
        Array.isArray(r.journeys.runs) && r.journeys.runs.every(j=>expected.delete(j.scenario+'-'+j.width) &&
          positive(j.retained) && j.staleAfter15m+j.endedAfter15m===j.retained) && !expected.size;
    }
    case 'syntheticCapacity': {
      const stage=r.stages?.at(-1);
      const names={products:1_000_000,listings:10_000_000,observations:100_000_000};
      return r.lastVerified===names.observations && r.lastRecovered===names.observations &&
        stage?.status==='verified' && stage.target===names.observations && stage.recovery?.integrity==='ok' &&
        stage.recovery.restoredReplayAdditions===0 && positive(stage.writerRowsPerSecond) &&
        Object.entries(names).every(([k,n])=>stage[k]===n && stage.recovery.restoredCounts?.[k]===n);
    }
    case 'privateRecovery':
      return r.kind==='private' && r.decision==='go-for-review' && r.restartAuthorized===false &&
        r.isolatedWriter===true && r.unresolvedChanges===0 && r.withinTime===true && positive(r.observations) && positive(r.cutoffMs) && r.cutoffMs<=context.now &&
        positive(r.maxRecoveryMs) && measured(r.elapsedMs) && r.elapsedMs>0 && r.elapsedMs<=r.maxRecoveryMs &&
        measured(r.lossMs) && measured(r.maxLossMs) && r.lossMs<=r.maxLossMs;
    case 'incidents':
      return r.tracking===true && positive(r.expectedProviders) && r.minimumJobs===3 && r.sampleLimit===12 &&
        Array.isArray(r.providers) && r.providers.length===r.expectedProviders &&
        new Set(r.providers.map(p=>p.provider)).size===r.expectedProviders &&
        r.providers.every(p=>typeof p.provider==='string' && p.provider.length>0 && p.schedule==='active' &&
          positive(p.targetMs) && p.targetMs%60000===0 && p.targetMs<=3600000 &&
          positive(p.cadenceMs) && p.cadenceMs%60000===0 && p.cadenceMs>=900000 && p.cadenceMs<=604800000 &&
          p.expectedMs===Math.max(p.cadenceMs,p.targetMs)+90000 && positive(p.measured) &&
          positive(p.sampled) && p.sampled<=r.sampleLimit && p.measured>=r.minimumJobs &&
          p.measured<=p.sampled && positive(p.lastComplete) && p.lastComplete<=context.observedMs &&
          context.now-p.lastComplete<p.expectedMs && ['quiet','resolved'].includes(p.status) &&
          Array.isArray(p.signals) && p.signals.every(s=>s.state==='resolved' && positive(s.resolvedMs) &&
            s.resolvedMs<=context.now));
    case 'liveShopping':
      return r.version===1 && r.revision===context.revision && r.status==='pass' && r.accepted===true && r.live===true &&
        Array.isArray(r.scenarios) && r.scenarios.length===3 &&
        ['memory','pc','auction'].every(id=>r.scenarios.some(s=>s.id===id && typeof s.source==='string' &&
          !!s.source && positive(s.acceptedIds) && positive(s.pages) && positive(s.requests) && measured(s.latencyMs) &&
          s.mismatches===0 && s.incompleteCosts===0 && s.verifiedAfterRestart===s.acceptedIds &&
          s.expiredChecks===s.acceptedIds && Array.isArray(s.gaps) && !s.gaps.length));
    case 'sustainedVolume':
      return checkTrial(r) && r.endMs<=context.observedMs && context.now-r.endMs<30*day;
    case 'redistribution':
      // A local preview with distribution held must never count as permission.
      return r.revision===context.revision && r.distribution==='approved' && hex(r.artifact,64) &&
        positive(r.artifacts) && r.approvedArtifacts===r.artifacts && r.unlicensed===0 && r.missingCredits===0 &&
        r.restricted===0 && r.privateFiles===0 && r.unclassified===0;
    case 'fullBenchmark':
      return r.complete===true && r.permitted===true && r.sample===false && hex(r.edition,64) &&
        positive(r.input) && positive(r.accepted) && measured(r.excluded) && r.input===r.accepted+r.excluded && r.replayAdded===0;
    case 'identityPrecision':
      return r.blinded===true && r.independent===true && r.synthetic===false && positive(r.minimumSupport) &&
        positive(r.trueJoins) && Number.isSafeInteger(r.falseJoins) && r.falseJoins>=0 &&
        r.trueJoins+r.falseJoins>=r.minimumSupport && measured(r.minimumPrecision) && r.minimumPrecision>0 &&
        r.minimumPrecision<=1 && r.trueJoins/(r.trueJoins+r.falseJoins)>=r.minimumPrecision && r.unreviewed===0;
    case 'payments':
      return r.synthetic===false && positive(r.independentReceipts) && r.independentReceipts===r.confirmed &&
        r.mismatches===0 && r.unreviewedReversals===0 && r.askOnly===0 && r.bidOnly===0;
    case 'host':
      return r.commissioned===true && r.private===true && r.rollbackOwnerAssigned===true &&
        measured(r.operatingCostMinor) && measured(r.maxCostMinor) && typeof r.currency==='string' && /^[A-Z]{3}$/.test(r.currency) &&
        r.operatingCostMinor<=r.maxCostMinor && positive(r.operatingDays) && r.singleWriter===true;
  }
  return false;
}

export function decide(input, context, audit) {
  const gates={};
  const scoped={...context,scope:input.scope};
  const matched=audit?.rows?.filter(r=>r.status==='matched')??[];
  const auditOK=audit?.bundles===true && audit.discrepant===0 && audit.matched===matched.length &&
    matched.every(r=>Number.isSafeInteger(r.expected)&&r.expected===r.actual) &&
    ['products','listings','observations','matrix','lifecycle.verified_active','badPointers','brokenReferences']
      .every(k=>matched.some(r=>r.metric===k)) &&
    audit.rows.every(r=>r.status==='matched'||(r.status==='unsupported'&&r.expected===null&&r.actual===null));
  for (const [key,[task,owner,,next]] of Object.entries(requirements)) {
    const entry=input.receipts?.[key];
    let reason=input.version===version || !entry ? validateReceipt(entry,scoped,key) : 'version';
    if (!reason) {
      try { if (!checkReport(key,entry.report,{...context,observedMs:entry.observedMs})) reason='insufficient_or_failed'; }
      catch { reason='malformed'; }
    }
    const cutoff = key==='privateRehearsal' ? entry?.report?.health?.asOfMs :
      key==='privateRecovery' ? entry?.report?.cutoffMs : key==='sustainedVolume' ? entry?.report?.endMs : entry?.observedMs;
    if (!reason && (!positive(cutoff) || cutoff>entry.observedMs || context.now-cutoff>=30*day)) reason='measurement_expired';
    if (!auditOK && !reason) reason='reconciliation_failed';
    let expiry=reason?null:Math.min(entry.expiresMs,cutoff+30*day);
    if (!reason && key==='incidents') {
      for(const p of entry.report.providers) expiry=Math.min(expiry,p.lastComplete+p.expectedMs);
    }
    gates[key]={task,owner,status:reason?'hold':'review_only',reason,
      expiresMs:expiry,
      evidence:reason?null:entry.digest,next};
  }
  const pilot=['privateRehearsal','privateRecovery','incidents','liveShopping','host'];
  return {version,revision:context.revision,clean:context.clean,asOfMs:context.now,
    scope:hex(input.scope,64)?input.scope:null,reconciled:auditOK,gates,
    privatePilot:pilot.every(k=>!gates[k].reason)?'review_only':'hold',
    commercial:'hold',deployment:'hold',automaticActions:false};
}

export async function assess(file) {
  const before=checkout();
  const input=evidence(file);
  const now=Date.now();
  const { audit }=await import('./reconcile-health.mjs');
  const { diagnose }=await import('../src/diagnostics.ts');
  const report=await audit(undefined,now);
  const sources=await diagnose(['--json']);
  const { inventory }=await import('../../../scripts/release-manifest.mjs');
  const { selection }=await import('./approved-scenarios.mjs');
  const artifacts=inventory();
  const routes=selection(null,null,before.revision,now);
  if (artifacts.revision!==before.revision || artifacts.distribution!=='hold' ||
      routes.live || routes.accepted || routes.scenarios.some(s=>s.requests!==null)) throw Error();
  const after=checkout();
  if (sources.targeted || before.revision!==after.revision || !before.clean) after.clean=false;
  if (Object.values(sources.totals).reduce((n,x)=>n+x,0)!==sources.rows.length) throw Error();
  // Review expiration at completion, not the start of an expensive measurement.
  return {...decide(input,{...after,now:Date.now()},report),
    privatePreview:{distribution:artifacts.distribution,tracked:artifacts.inventory.tracked,
      byDisposition:artifacts.inventory.totals,bytes:artifacts.files.reduce((sum,f)=>sum+f.bytes,0)},
    noGrantControl:routes.scenarios.map(s=>({scenario:s.id,gaps:s.gaps})),
    reconciliation:{scope:report.scope,asOfMs:report.asOfMs,matched:report.matched,unsupported:report.unsupported,
      discrepant:report.discrepant,metrics:Object.fromEntries(report.rows.map(r=>[r.metric,r.actual]))},
    configurationOnly:{registered:sources.rows.length,states:sources.totals}};
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv.length>3) throw Error();
    const result=await assess(process.argv[2]);
    console.log(JSON.stringify(result,null,2));
    process.exitCode=1; // An offline assessment can never clear a commercial deployment.
  } catch {
    console.error(JSON.stringify({version,commercial:'hold',deployment:'hold',reason:'assessment_unavailable'}));
    process.exitCode=2;
  }
}
