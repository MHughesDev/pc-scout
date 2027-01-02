import { literal, exact, partKey, type Part } from '../claims/scope.js';

const applicability = {
  keyboard: ['layout','switchType','receiver'],
  mouse: ['sensor','receiver'],
  headset: ['channels','impedanceOhm','receiver'],
  microphone: ['inputPowerV'],
  speakers: ['channels','impedanceOhm','passive'],
  sound_card: ['channels','sampleRateKHz'],
  webcam: ['capture'],
  capture_card: ['capture','passthrough'],
};
type Category = keyof typeof applicability;
interface VideoMode { width: number; height: number; fps: number; codec: string }
export interface Peripheral extends Part {
  category: Category; region: string; sku: string; kind: 'device'; connection?: string;
  layout?: string; switchType?: string; sensor?: string; receiver?: 'included' | 'absent' | 'unneeded';
  channels?: string; impedanceOhm?: number; inputPowerV?: number; passive?: boolean; sampleRateKHz?: number;
  capture?: VideoMode[]; passthrough?: VideoMode[];
}

export function peripheralKey(r: Request) {
  return JSON.stringify([partKey(r), r.sku, r.category, r.region, r.layout]);
}
export function identity(row: Record<string, unknown>, category: string) {
  if (row.kind !== 'device' || !exact(row.sku) || row.category !== category ||
      !Object.hasOwn(applicability, category) || typeof row.region !== 'string' || !/^[A-Z]{2}$/.test(row.region) ||
      (category === 'keyboard' && !literal(row.layout))) return false;
  const allowed = ['category','mpn','revision','section','kind','region','sku','connection',
    ...applicability[category as Category]];
  return Object.keys(row).every(k => allowed.includes(k));
}

interface Host {
  connection?: string; receiverPresent?: boolean; layout?: string; sensor?: string; switchType?: string;
  inputPowerV?: number; supportedOhm?: number[]; amplifier?: boolean; channels?: string; sampleRateKHz?: number;
  mode?: VideoMode; purpose?: 'capture' | 'passthrough';
}
export function hostChecks(item: Peripheral, host: Host) {
  const result: Record<string, boolean | undefined> = {};
  const same = (a: unknown, b: unknown) => a == null || b == null ? undefined : a === b;
  result.connection = same(item.connection, host.connection);
  const applies = (key: string) => applicability[item.category].includes(key);
  if (applies('receiver')) {
    result.receiver = item.receiver === 'absent' ? host.receiverPresent : item.receiver ? true : undefined;
  }
  for (const key of ['layout','sensor','switchType','channels','sampleRateKHz','inputPowerV'] as const) {
    if (applies(key)) result[key] = same(item[key], host[key]);
  }
  if (applies('impedanceOhm')) result.impedanceOhm = item.impedanceOhm == null ? undefined :
    host.supportedOhm?.includes(item.impedanceOhm);
  if (applies('passive')) result.amplifier = item.passive == null ? undefined : !item.passive || host.amplifier;
  return result;
}

function attributes(row: Record<string, unknown>) {
  for (const key of ['layout','switchType','sensor','channels','connection']) {
    if (key in row && !literal(row[key])) return false;
  }
  if ('receiver' in row && !['absent','included','unneeded'].some(s => s === row.receiver)) return false;
  if ('passive' in row && typeof row.passive !== 'boolean') return false;
  for (const key of ['impedanceOhm','inputPowerV','sampleRateKHz']) {
    if (!(key in row)) continue;
    const n = row[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e6 || (!n && key !== 'inputPowerV')) return false;
  }
  return true;
}

import { readTable, type Adapter } from './table.js';
function mode(value: unknown): value is VideoMode {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return false;
  const v = value as VideoMode;
  return Number.isInteger(v.width) && v.width > 0 && v.width <= 32768 &&
    Number.isInteger(v.height) && v.height > 0 && v.height <= 32768 &&
    typeof v.fps === 'number' && v.fps > 0 && v.fps <= 2000 && literal(v.codec);
}
export const peripherals: Adapter<Peripheral> = {
  parser: 'pc-127.v1', categories: Object.keys(applicability), key: peripheralKey,
  parse(row, scope) {
    if (!identity(row, scope.category) || !attributes(row)) return null;
    for (const key of ['capture','passthrough']) {
      const modes = row[key];
      if (key in row && (!Array.isArray(modes) || !modes.length || modes.length > 128 || !modes.every(mode))) return null;
    }
    return row as unknown as Peripheral;
  },
};

type Request = Pick<Peripheral, 'category'|'sku'|'region'|'mpn'|'revision'|'layout'|'section'>;
export function assessPeripheral(dir: string, request: Request, host: Host, now: number) {
  const release = readTable(peripherals,dir,now);
  const row = release?.table.rows.find(r => peripheralKey(r) === peripheralKey(request));
  if (!release || !row) return { status: 'unknown', reason: 'no-exact-row' };
  const checks = hostChecks(row, host);
  if ('capture' in row || 'passthrough' in row || row.category === 'webcam' || row.category === 'capture_card') {
    const formats = host.purpose && row[host.purpose];
    const m = host.mode;
    checks.mode = formats && mode(m) ? formats.some(f => f.width === m.width && f.height === m.height &&
      f.fps === m.fps && f.codec === m.codec) : undefined;
  }
  const results = Object.values(checks);
  const { source, edition, verifiedMs, license } = release.table.scope;
  return { status: results.includes(false) ? 'incompatible' : results.includes(undefined) ? 'unknown' : 'compatible',
    missing: Object.keys(checks).filter(key => checks[key] === undefined), checks,
    source, edition, verifiedMs, license, record: row };
}
