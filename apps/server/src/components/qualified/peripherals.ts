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

export function peripheralKey(r: Peripheral) {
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
