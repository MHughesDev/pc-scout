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
