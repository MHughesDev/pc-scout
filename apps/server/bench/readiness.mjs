// Offline review of private aggregate receipts. No host access, publication or live requests.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
    now<entry.expiresMs && now-entry.observedMs<=30*day;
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
  const revision=git(['rev-parse','HEAD']);
  return {revision,clean:hex(revision,40)&&!git(['status','--porcelain','--untracked-files=normal'])};
}

function evidence(file) {
  if (!file) return {};
  const stat=lstatSync(file);
  if (!stat.isFile() || stat.size>2_000_000 || (process.platform!=='win32' && (stat.mode&0o077))) throw Error();
  const parsed=JSON.parse(readFileSync(file,'utf8'));
  if (parsed?.version!==version || !hex(parsed.scope,64) || !object(parsed.receipts)) throw Error();
  return parsed;
}
