import { bounded } from '../claims/store.js';
import { kits } from './kits.js';
import { memoryOffer } from './filter.js';
try {
  const [dir,request] = process.argv.slice(2);
  if (!dir || !request) throw Error();
  const { offer,filters } = JSON.parse(bounded(request,16000));
  const items = kits(dir,Date.now());
  const selected = items.find(k => k.maker === offer.maker && k.mpn === offer.mpn && k.revision === offer.revision);
  console.log(JSON.stringify({ kits:items.filter(k=>k.unit==='kit').length,
    modules:items.filter(k=>k.unit==='module').length, unresolved:items.filter(k=>k.reasons.length).length,
    result:selected ? memoryOffer(selected,offer,filters) : null }));
} catch { console.error('Invalid private memory request or unsupported edition'); process.exitCode=1; }
