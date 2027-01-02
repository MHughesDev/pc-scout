export type SignalMode = { screen:string; width:number; height:number; hz:number };
export type DisplayHop = {
  id:string;
  kind:'monitor'|'docking_station'|'kvm'|'cables_adapters'|'host';
  source?:string;
  // Ports are ordered from the chosen host toward the screen.
  input?:string;
  output?:string;
  screens:string[];
  video?:boolean;
  altMode?:boolean;
  requiresAltMode?:boolean;
  contested?:boolean;
  options?:{ modes:SignalMode[]; dataGbps?:number; chargingW?:number }[];
  exhaustive?:boolean;
};
export interface DisplayLayout {
  modes:SignalMode[];
  hops:DisplayHop[];
  // Data and charging can terminate at the dock. Require them only on
  // the designated portion of the signal path.
  usb?:{ through:string; gbps:number };
  power?:{ through:string; watts:number };
}
const name = (v:unknown):v is string => typeof v==='string' && !!v.trim() && v.length<=100 &&
  !/^(?:unknown|n\/?a|unspecified|[-?]+)$/i.test(v.trim());
const positive = (v:number) => Number.isFinite(v) && v>0;
const mode = (m:SignalMode) => name(m.screen) && Number.isSafeInteger(m.width) && positive(m.width) &&
  Number.isSafeInteger(m.height) && positive(m.height) && positive(m.hz);
const same = (a:SignalMode,b:SignalMode) => a.screen===b.screen && a.width===b.width && a.height===b.height && a.hz===b.hz;

export function displayPath({modes,hops,usb,power}:DisplayLayout) {
  if (!Array.isArray(modes) || !modes.length || modes.length>8 || !modes.every(mode) ||
      new Set(modes.map(m=>m.screen)).size!==modes.length || !Array.isArray(hops) ||
      !hops.length || hops.length>32 || new Set(hops.map(h=>h.id)).size!==hops.length) throw Error('invalid-layout');
  const end = (id:string) => hops.findIndex(h=>h.id===id);
  if ((usb && (!positive(usb.gbps) || end(usb.through)<0)) ||
      (power && (!positive(power.watts) || end(power.through)<0))) throw Error('invalid-requirement');
  for (const requirement of [usb,power]) {
    if (!requirement) continue;
    const target = hops[end(requirement.through)]!;
    // A charging or data requirement must follow one contiguous branch.
    if (!Array.isArray(target.screens) || !target.screens.length || !target.screens.some(screen =>
      hops.slice(0,end(requirement.through)+1).every(h => Array.isArray(h.screens) && h.screens.includes(screen)))) {
      throw Error('disconnected-requirement');
    }
  }
  const last = new Map<string,DisplayHop>();
  const checks = hops.map((hop,i) => {
    if (!name(hop.id) || !['monitor','docking_station','kvm','cables_adapters','host'].includes(hop.kind) ||
      !Array.isArray(hop.screens) || !hop.screens.length || new Set(hop.screens).size!==hop.screens.length ||
      hop.screens.some(s=>!modes.some(m=>m.screen===s))) throw Error('invalid-hop');
    if ((hop.source !== undefined && typeof hop.source !== 'string') ||
      [hop.video,hop.altMode,hop.requiresAltMode,hop.contested,hop.exhaustive].some(v=>v!==undefined && typeof v!=='boolean') ||
      (hop.kind==='monitor' && hop.screens.length!==1)) throw Error('invalid-capability');
    const requested = modes.filter(m=>hop.screens.includes(m.screen));
    const missing = new Set<string>(), blocked = new Set<string>();
    const attributed = name(hop.source) && !hop.contested;
    if (!attributed) missing.add('undisputed source');
    if (hop.video !== true) {
      if (attributed && hop.video===false) blocked.add('video unavailable');
      else missing.add('video support');
    }
    if (hop.requiresAltMode || [hop.input,hop.output].some(v=>/^(?:USB[- ]?C|Type[- ]?C)$/i.test(v ?? ''))) {
      if (attributed && hop.altMode===false) blocked.add('alternate mode unsupported');
      else if (hop.altMode!==true) missing.add('alternate mode');
    }
    for (const screen of hop.screens) {
      const previous = last.get(screen);
      if (!previous) {
        if (hop.kind!=='host') missing.add('host for '+screen);
      } else {
        if (hop.kind==='host' || previous.kind==='monitor') throw Error('disconnected-route');
        if (!name(previous.output) || !name(hop.input)) missing.add('port direction for '+screen);
        else if (previous.output!==hop.input && attributed && name(previous.source) && !previous.contested) {
          blocked.add('port direction for '+screen);
        }
      }
      last.set(screen,hop);
    }
    const gbps = usb && i<=end(usb.through) ? usb.gbps : 0;
    const watts = power && i<=end(power.through) ? power.watts : 0;
    const options = hop.options ?? [];
    if (!Array.isArray(options) || options.length>256 || options.some(o => !Array.isArray(o.modes) ||
        o.modes.length>8 || !o.modes.every(mode) || new Set(o.modes.map(m=>m.screen)).size!==o.modes.length ||
        [o.dataGbps,o.chargingW].some(v=>v!==undefined && (!Number.isFinite(v) || v<0)))) throw Error('invalid-option');
    const matching = options.filter(o => o.modes.length===requested.length &&
      requested.every(m=>o.modes.some(other=>same(m,other))));
    const qualified = matching.filter(o => (!gbps || (o.dataGbps ?? -1)>=gbps) &&
      (!watts || (o.chargingW ?? -1)>=watts));
    if (!qualified.length) {
      const reason = !matching.length ? 'simultaneous display modes' : 'simultaneous USB data and charging';
      const unknown = matching.some(o => (gbps && o.dataGbps===undefined) || (watts && o.chargingW===undefined));
      if (attributed && hop.exhaustive===true && hop.options && !unknown) blocked.add(reason);
      else missing.add(reason);
    }
    return { id:hop.id,kind:hop.kind,source:hop.source,matching:attributed && !blocked.size && !missing.size ? qualified.length : 0,
      missing:[...missing],blocked:[...blocked] };
  });
  const incomplete = modes.filter(m=>last.get(m.screen)?.kind!=='monitor').map(m=>m.screen);
  const failed = checks.find(h=>h.blocked.length);
  const unresolved = checks.find(h=>h.missing.length);
  return { status:failed ? 'incompatible' : unresolved || incomplete.length ? 'unknown' : 'compatible',
    limitingHop:failed?.id ?? unresolved?.id ?? null, incomplete, checks };
}
