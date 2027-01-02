import { loadDisplays } from './display-snapshot.js';
import { revision } from './display-build.js';
import { loadSnapshots } from './snapshot.js';

// Count signatures only. Equal size and resolution are common across products.
function signature(pixels?:string|null,inches?:string|number|null) {
  const m = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/i.exec(pixels ?? '');
  if (!m || !/^[1-9]\d{0,2}(?:\.\d+)?$/.test(String(inches))) return;
  return [Number(m[1]),Number(m[2]),Number(inches)].join('/');
}
export function panelEvidence() {
  const epa = loadSnapshots().find(s=>s.source.id==='qbg3-d468')!;
  const edid = loadDisplays();
  const classes = new Map<string,Set<string|undefined>>();
  const measurements = new Map<string,number>();
  let knownGroups = 0;
  for (const [code,maker,,pixels,inches] of edid.rows) {
    const key = signature(pixels,inches);
    if (!classes.has(code)) classes.set(code,new Set());
    classes.get(code)!.add(key && !maker.endsWith('...') ? JSON.stringify([maker,key]) : undefined);
    if (key) {
      knownGroups++;
      measurements.set(key,(measurements.get(key) ?? 0)+1);
    }
  }
  let comparable = 0, sharedShape = 0, multipleGroups = 0;
  for (const row of epa.rows) {
    const key=signature(row.native_resolution_pixels,row.screen_size_inches);
    if (!key) continue;
    comparable++;
    const n = measurements.get(key) ?? 0;
    if (n) sharedShape++;
    if (n>1) multipleGroups++;
  }
  const consistent = [...classes.values()].filter(x=>x.size===1 && !x.has(undefined)).length;
  return { edid: { revision, groups:edid.rows.length, knownGroups, codes:classes.size, consistent,
    unresolved:classes.size-consistent }, epa:{ edition:epa.source.dataSha256,records:epa.rows.length,comparable,
    sharedShape,multipleGroups }, linkedProducts:0 };
}
