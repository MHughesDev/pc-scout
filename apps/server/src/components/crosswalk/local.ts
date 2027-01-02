import { canonicalGtin } from '@pc-scout/core';
import { loadWeeks } from '../../market/refresh.mjs';
import { loadSnapshots } from '../../energy/snapshot.js';
import { loadDisplays } from '../../energy/display-snapshot.js';
import { revision } from '../../energy/display-build.js';
import { loadReferences,releases } from '../snapshot.js';
import { loadPci,pciRelease } from '../pci-snapshot.js';
import { loadUsb,usbRelease } from '../usb-snapshot.js';
import { componentBook } from '../routes.js';
import { busKey,gtinKey,weekly,scopedParts,type Candidate,type Level } from './index.js';
import { evaluate,type Query } from './evaluate.js';

export function localCandidates(dirs: string[] = [], now = Date.now()) {
  if (dirs.length > 8) throw Error('too-many-editions');
  const refs = loadReferences();
  const columns = componentBook(refs)({}).coverage;
  const unmapped = columns.map(c => ({ source:c.source, release:releases[c.source].commit, group:c.group,
    fields:c.fields.filter(f => !c.hardware.some(h => h.from === f.key)).map(f => f.key) }));
  const levels: Record<string,Level> = { chipset:'chipset',motherboard:'board',soc:'controller',gpu:'family' };
  const rows: Candidate[] = refs.map(r => ({ source:r.source,release:releases[r.source].commit,
    id:r.group+'/'+r.id,level:levels[r.group] ?? 'model',keys:[r.source+':'+r.group+':'+r.id],rejected:[] }));
  for (const [source,release,records] of [
    ['pci',pciRelease.version,loadPci().records],['usb',usbRelease.version,loadUsb().records],
  ] as const) {
    for (const [id,item] of records) {
      rows.push({ source,release,id,keys:[busKey(source,id)],
        level:item?.kind === 'vendor' ? 'vendor' : item?.kind === 'subsystem' ? 'subsystem' : 'controller',
        rejected:item ? [] : ['conflicting-names'] });
    }
  }
  for (const {source,rows:items} of loadSnapshots()) for (const item of items) {
    const codes = (item.upc?.split(';') ?? []).map(canonicalGtin);
    rows.push({ source:'epa/'+source.id,release:source.dataSha256,id:item.pd_id,level:'family',
      keys:[...new Set(codes.flatMap(v => v ? [gtinKey(v)] : []))],
      rejected:codes.some(c => !c) ? ['invalid-code'] : [] });
  }
  for (const [i,[code]] of loadDisplays().rows.entries()) {
    rows.push({ source:'edid', release:revision, level:'model', id:code+'/'+i, keys:['edid:'+code],
      rejected:['display-code-only'] });
  }
  rows.push(...weekly(loadWeeks(null).weeks));
  for (const dir of dirs) rows.push(...scopedParts(dir,now));
  return (query:Query) => ({ ...evaluate(rows,query), unmapped });
}
