import { hardwareFields, validAttributeFilters, type PartCategory, type HardwareAttributes,
  type SpecProvenance } from '@pc-scout/core';
import type { Snapshot } from './identity.js';

export const policy = 'pc-156.v1';
const conditional: Record<string, { parent: string; applies: (v: unknown) => boolean | undefined }> = {};
function when(keys: string, parent: string, applies: (value: unknown) => boolean | undefined) {
  for (const key of keys.split(' ')) conditional[key] = { parent, applies };
}
const yes = (value: unknown) => value === true;
when('memory.xmpVersion', 'memory.xmp', yes);
when('memory.expoVersion', 'memory.expo', yes);
when('motherboard.wifiStandard', 'motherboard.wifi', yes);
when('cooler.radiatorMm', 'cooler.type', v => v === 'Custom loop' ? undefined : v === 'AIO liquid');
when('cooler.fanSizeMm', 'cooler.fanCount', v => Number(v) > 0);
when('laptop_parts.batteryWh laptop_parts.batteryMah', 'laptop_parts.type', v => v === 'Battery');
when('laptop_parts.panel laptop_parts.sizeInches laptop_parts.width laptop_parts.height laptop_parts.panelInterface',
  'laptop_parts.type', v => v === 'Screen');
when('server_parts.module server_parts.rateGbps', 'server_parts.type', v => v === 'Transceiver');
when('storage.m2Key', 'storage.formFactor', v => String(v).startsWith('M.2'));
when('storage.rpm', 'storage.media', v => v === 'sas' ? undefined : v === 'hdd' || v === 'hybrid');
when('storage.nand storage.tbw', 'storage.media', v => v === 'sas' || v === 'hybrid' ? undefined :
  v === 'nvme' || v === 'ssd_sata' || v === 'emmc');
when('storage.pcieGen storage.pcieLanes', 'storage.protocol', v => v === 'NVMe' ? true :
  v === 'SATA' || v === 'SAS' ? false : undefined);

type Origin = 'structured' | 'title' | 'description' | 'inferred' | 'unattributed';
function origin(p: SpecProvenance | undefined, key: string): Origin {
  const source = p?.[key]?.source;
  return source === 'structured' || source === 'title' || source === 'description' || source === 'inferred'
    ? source : 'unattributed';
}
function counts() { return { slots: 0, eligible: 0, unknown: 0, inapplicable: 0, conflicting: 0, present: 0, rawPresent: 0 }; }
function rate(n: number, d: number) { return d ? n / d : null; }
const placeholder = /^(?:unknown|unspecified|n\/?a|not (?:applicable|available|known|specified)|none|varies|undefined|null|[-?]+)$/i;

// One slot per declared category field per latest listing. Retain counters only.
// Conditional rules require direct, uncontested evidence for the controlling field.
export function fieldCounter(category: PartCategory) {
  const schema = hardwareFields(category);
  const fields = Object.keys(schema).map(key => {
    const rule = conditional[key];
    return { key, rule, supply: { measured: 0, supplied: 0, extracted: 0, stored: 0 }, byOrigin: { structured: counts(), title: counts(), description: counts(),
      inferred: counts(), unattributed: counts() }, ...counts() };
  });
  let listings = 0;
  function record(row: Pick<Snapshot, 'specs' | 'provenance'> & Partial<Pick<Snapshot, 'supply'>>) {
    const { specs, provenance } = row;
    const part = specs?.kind === 'part' && specs.category === category ? specs : undefined;
    const values: HardwareAttributes = part?.attributes ?? {};
    const disputed = new Set(part?.attributeConflicts);
    // A missing trace (including pre-instrumentation data) does not mean missing upstream fields.
    const trace = part && row.supply?.version === 1 ? row.supply : undefined;
    function observed(key: string) {
      const value = values[key], source = origin(provenance, key);
      return value != null && source !== 'inferred' && source !== 'unattributed' && !disputed.has(key)
        && (typeof value !== 'string' || !placeholder.test(value.trim()))
        && validAttributeFilters(category, { [key]: value });
    }
    listings++;
    for (const field of fields) {
      const { key, rule } = field;
      const known = observed(key);
      const applicable = !rule ? true : observed(rule.parent) ? rule.applies(values[rule.parent]) : undefined;
      const conflict = disputed.has(key) || (applicable === false && known);
      const source = origin(provenance, key);
      if (trace && !trace.ambiguous.includes(key)) {
        if (trace.supplied.includes(key)) {
          field.supply.measured++;
          field.supply.supplied++;
          if (trace.extracted.includes(key)) {
            field.supply.extracted++;
            if (source === 'structured' && known && !conflict) field.supply.stored++;
          }
        } else if (!trace.clipped) field.supply.measured++;
      }
      const attribution = field.byOrigin[source];
      for (const result of [field, attribution]) {
        result.slots++;
        if (applicable === undefined) result.unknown++;
        else if (!applicable) result.inapplicable++;
        else result.eligible++;
        if (conflict) result.conflicting++;
        else if (known) {
          result.rawPresent++;
          if (applicable) result.present++;
        }
      }
    }
  }

  function report() {
    const rows = fields.map(({ rule, ...f }) => ({
      ...f, conditionalOn: rule?.parent ?? null, missing: f.eligible - f.present,
      rawRate: rate(f.rawPresent, f.slots), eligibleRate: rate(f.present, f.eligible),
    })).sort((a,b) => b.missing - a.missing || b.conflicting - a.conflicting || a.key.localeCompare(b.key));
    const totals = rows.reduce((sum,f) => {
      for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += f[key];
      return sum;
    }, counts());
    return { policy, category, listings, fields: rows, ...totals,
      rawRate: rate(totals.rawPresent, totals.slots), eligibleRate: rate(totals.present, totals.eligible) };
  }
  return { record, report };
}

export interface FieldRequest {
  token: string;
  category: PartCategory;
  provider?: string;
}

export function scanFields(db: import('node:sqlite').DatabaseSync, q: FieldRequest) {
  const counter = fieldCounter(q.category);
  const sql = "SELECT s.snapshot FROM offers o JOIN observations s ON s.id=o.latest WHERE s.kind='part' AND s.category=?" +
    (q.provider === undefined ? '' : ' AND o.provider=?');
  const params = q.provider === undefined ? [q.category] : [q.category, q.provider];
  for (const row of db.prepare(sql).iterate(...params)) counter.record(JSON.parse(String(row.snapshot)));
  return { ...counter.report(), provider: q.provider ?? null };
}
