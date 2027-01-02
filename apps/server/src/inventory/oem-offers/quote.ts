import { manufacturer } from './manufacturers.js';

type Selection = {
  slot: string; component: string; quantity: number;
  kind: 'memory' | 'storage' | 'power' | 'cpu' | 'other';
};
type Configuration = {
  family: string; order: string; configuration: string; type: 'complete' | 'barebones';
  total: string; basis: 'selected-total' | 'starting'; validFrom: string; validUntil: string;
  selections: Selection[];
};
export type OemFile = {
  source: string; host: string; region: 'US'; currency: 'USD'; supplier: string;
  observedAt: string; rights: 'collection-comparison-and-history'; until: string;
  offers: Configuration[];
};

function instant(value: string) {
  const ms = Date.parse(value);
  if (!Number.isSafeInteger(ms) || ms < 0 || new Date(ms).toISOString() !== value)
    throw new Error('Invalid UTC instant');
  return ms;
}

const code = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.+#/-]{0,79}$/.test(v) &&
  !/^(?:none|undefined|null|unknown|tbd|n\/a)$/i.test(v);

function parts(rows: Selection[]) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 128) throw new Error('Missing bill of materials');
  const slots = new Set<string>();
  return rows.map(s => {
    if (!code(s.slot) || !code(s.component) || slots.has(s.slot) || Object.keys(s).length !== 4 ||
        !['memory','storage','power','cpu','other'].includes(s.kind) ||
        !Number.isSafeInteger(s.quantity) || s.quantity < 1 || s.quantity > 1024) throw new Error('Ambiguous selection');
    slots.add(s.slot);
    return { slot:s.slot, component:s.component, quantity:s.quantity, kind:s.kind };
  }).sort((a,b) => a.slot < b.slot ? -1 : 1);
}

export function oemEdition(file: OemFile, now = Date.now()) {
  const profile = manufacturer(file.source);
  const time = instant(file.observedAt);
  if (!Number.isSafeInteger(now) || file.region !== 'US' || file.currency !== 'USD' || file.host !== profile.domain ||
      !code(file.supplier) || file.rights !== 'collection-comparison-and-history' || instant(file.until) <= now ||
      time > now || !Array.isArray(file.offers) || !file.offers.length || file.offers.length > 2000)
    throw new Error('Invalid manufacturer file');
  const seen = new Set<string>();
  const rows = file.offers.map(r => {
    if (![r.order,r.family,r.configuration].every(code) || !['complete','barebones'].includes(r.type) ||
        Object.keys(r).length !== 9 || !['selected-total','starting'].includes(r.basis) ||
        typeof r.total !== 'string' || !/^(?:0|[1-9]\d{0,7})\.\d{2}$/.test(r.total) || r.total === '0.00')
      throw new Error('Invalid manufacturer quote');
    const key = r.order + ':' + r.configuration;
    if (seen.has(key)) throw new Error('Repeated manufacturer configuration');
    seen.add(key);
    const from = instant(r.validFrom), until = instant(r.validUntil);
    if (until <= from) throw new Error('Quote date order');
    const selections = parts(r.selections);
    const kinds = new Set(selections.map(s => s.kind));
    if (r.type === 'complete' && !(kinds.has('cpu') && kinds.has('memory') && kinds.has('storage')))
      throw new Error('Incomplete hardware evidence');
    const reason = r.basis === 'starting' ? 'starting' : time < from || time >= until ? 'outside-window' : null;
    return { key, order:r.order, family:r.family, configuration:r.configuration, type:r.type, selections, from, until,
      reason, cents:reason ? null : Number(r.total.replace('.','')), memory:kinds.has('memory'),
      storage:kinds.has('storage'), power:kinds.has('power') };
  }).sort((a,b) => a.key < b.key ? -1 : 1);
  return { source:file.source, supplier:file.supplier, time, rows };
}
