import type { CompatibilityField, CompatibilityStatus } from './index.js';

type Proof = Omit<CompatibilityField, 'field' | 'value'>;
type Reading = number | undefined;
interface Supply {
  id: string; limitW?: number; plugs: { id: string; type: string; limitW?: number }[];
}
export interface PowerPlan {
  proof: Proof;
  basis?: 'rated-output' | 'peak' | 'TDP';
  outputW?: number;
  systemRequiredW?: number;
  supplies: (Supply & { rail: string })[];
  rails: { id: string; limitW?: number }[];
  loads: { id: string; type: string; plug: string; watts?: number }[];
  headers: { id: string; limitA?: number; fans: { id: string; currentA?: number }[] }[];
}
interface Constraint {
  id: string; unit: 'A' | 'W' | 'mm' | 'plugs'; needed: number | null; available: number | null;
  status: CompatibilityStatus; shortfall: number | null;
}
function micro(n: Reading) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e6) return null;
  const value = Math.round(n * 1e6);
  return value / 1e6 === n ? value : null;
}
function unique(items: { id: string }[]) {
  if (items.some(v => !v.id.trim()) || new Set(items.map(v => v.id)).size !== items.length) {
    throw Error('ambiguous resource ID');
  }
}

function limit(id: string, unit: Constraint['unit'], values: Reading[], available: Reading, exact = false): Constraint {
  const amount = values.map(micro);
  const ceiling = micro(available);
  const total = amount.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const needed = amount.includes(null) || !Number.isSafeInteger(total) ? null : total;
  const delta = ceiling === null || needed === null ? null : (exact ? Math.abs(needed - ceiling) : Math.max(needed - ceiling, 0));
  return { id, unit, needed: needed == null ? null : needed / 1e6, available: ceiling == null ? null : ceiling / 1e6,
    status: delta == null ? 'unknown' : delta > 0 ? 'incompatible' : 'compatible',
    shortfall: delta == null ? null : delta / 1e6 };
}

export function powerChecks(plan: PowerPlan) {
  const plugs = plan.supplies.flatMap(cable => cable.plugs);
  for (const list of [plan.rails, plan.supplies, plan.headers, plugs, plan.loads, plan.headers.flatMap(h => h.fans)]) unique(list);
  const checks = [
    limit('system', 'W', [plan.systemRequiredW || undefined], plan.basis === 'rated-output' ? plan.outputW : undefined),
    limit('loads', 'W', plan.loads.map(l => l.watts), plan.basis === 'rated-output' ? plan.outputW : undefined),
  ];
  for (const load of plan.loads) {
    const plug = plugs.find(p => p.id === load.plug);
    checks.push(limit('connector:' + load.id, 'plugs', [1], !load.type || !load.plug || (plug && !plug.type)
      ? undefined : Number(plug?.type === load.type)));
  }
  for (const plug of plugs) {
    const attached = plan.loads.filter(l => l.plug === plug.id);
    if (!attached.length) continue;
    checks.push(limit('dedicated:' + plug.id, 'plugs', [attached.length], 1),
      limit('plug:' + plug.id, 'W', attached.map(l => l.watts), plug.limitW));
  }
  const railLoads = new Map<string, Reading[]>();
  for (const cable of plan.supplies) {
    const loads = plan.loads.filter(l => cable.plugs.some(p => p.id === l.plug)).map(l => l.watts);
    if (!loads.length) continue;
    checks.push(limit('cable:' + cable.id, 'W', loads, cable.limitW));
    if (!railLoads.has(cable.rail)) railLoads.set(cable.rail, []);
    railLoads.get(cable.rail)!.push(...loads);
  }
  for (const [rail, loads] of railLoads) {
    checks.push(limit('rail:' + rail, 'W', loads, plan.rails.find(r => r.id === rail)?.limitW));
  }
  for (const header of plan.headers) if (header.fans.length) {
    checks.push(limit('header:' + header.id, 'A', header.fans.map(f => f.currentA), header.limitA));
  }
  return checks;
}

export interface CoolingLayout {
  proof: Proof;
  // All occupied depths share the corresponding compartment. Explicit
  // zero is needed for a component that does not occupy that space.
  caseDepthMm?: number; gpuLengthMm?: number; radiatorMm?: number; frontFanMm?: number;
  caseWidthMm?: number; gpuHeightMm?: number; cableBendMm?: number;
  coolerMm?: number; maxCoolerMm?: number; ramHeightMm?: number; underCoolerMm?: number;
  fanMm?: number; fanMountMm?: number; padMm?: number; specifiedPadMm?: number;
}
export function fitChecks(m: CoolingLayout) {
  return [
    limit('card-and-front-stack', 'mm', [m.gpuLengthMm, m.radiatorMm, m.frontFanMm], m.caseDepthMm),
    limit('card-and-cable', 'mm', [m.gpuHeightMm, m.cableBendMm], m.caseWidthMm),
    limit('tower', 'mm', [m.coolerMm], m.maxCoolerMm),
    limit('under-cooler', 'mm', [m.ramHeightMm], m.underCoolerMm),
    limit('fan-mount', 'mm', [m.fanMm || undefined], m.fanMountMm, true),
    limit('pad', 'mm', [m.padMm || undefined], m.specifiedPadMm || undefined, true),
  ];
}

function attributable(proof: Proof) {
  return proof && !proof.conflict && proof.license?.trim() && Number.isSafeInteger(proof.verifiedMs) && proof.verifiedMs > 0 &&
    proof.confidence > 0 && proof.confidence <= 1 && (proof.source === 'user' || /^https:\/\/[^@?#\s]+$/.test(proof.source));
}

export function assessInstallation(plan: PowerPlan, layout: CoolingLayout) {
  const observed = (proof: Proof, checks: Constraint[]) => attributable(proof) ? checks :
    checks.map(c => ({ ...c, status: 'unknown' as const, shortfall: null }));
  const checks = [...observed(plan.proof, powerChecks(plan)), ...observed(layout.proof, fitChecks(layout))];
  const limiting = checks.filter(c => c.status === 'incompatible');
  const unresolved = checks.filter(c => c.status === 'unknown').map(c => c.id);
  if (!plan.loads.length) unresolved.push('cabling-plan');
  if (!plan.headers.some(h => h.fans.length)) unresolved.push('fan-plan');
  const status: CompatibilityStatus = limiting.length ? 'incompatible' : unresolved.length ? 'unknown' : 'compatible';
  return { status, checks, limiting, unresolved, proof: [plan.proof, layout.proof],
    knownChecks: checks.filter(c => c.status !== 'unknown').length, thermalPerformance: 'unknown' as const };
}
