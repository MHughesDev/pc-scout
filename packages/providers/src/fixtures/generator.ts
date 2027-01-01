import type { RawListing } from '@pc-scout/core';

/**
 * Deterministic fixture generator.
 *
 * The sandbox this ships from has no outbound access to real listing sites
 * (see docs/SPEC.md §12), and CI/offline dev shouldn't depend on the network
 * either. This generates realistic, internally-consistent listings — plausible
 * titles, prices, images, conditions — for any provider definition, seeded so
 * the same query always reproduces the same corpus. Every downstream stage
 * (normalize, parse, dedupe, rank, stream) runs on this identically to how it
 * runs on real provider output.
 */

let seedState = 42;
function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashSeed(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  return Math.abs(h) || 1;
}

const CPUS_DESKTOP = [
  'Ryzen 5 5600', 'Ryzen 7 5800X', 'Ryzen 9 5900X', 'Ryzen 5 7600X', 'Ryzen 7 7700X', 'Ryzen 9 7950X',
  'i5-12400F', 'i5-13600K', 'i7-12700K', 'i7-13700K', 'i9-13900K', 'i5-10400', 'i7-9700K',
];
const GPUS_DESKTOP = [
  'RTX 3060', 'RTX 3060 Ti', 'RTX 3070', 'RTX 3080', 'RTX 4060', 'RTX 4070', 'RTX 4070 Ti', 'RTX 4090',
  'RX 6600', 'RX 6700 XT', 'RX 6800 XT', 'RX 7800 XT', 'GTX 1660 Super', 'RTX 2060',
];
const RAM = [8, 16, 32, 64];
const STORAGE = ['256GB SSD', '512GB NVMe', '1TB NVMe', '2TB NVMe + 1TB HDD', '1TB SSD + 2TB HDD'];
const CASES = ['NZXT H510', 'Corsair 4000D', 'Lian Li O11 Dynamic', 'Fractal Meshify C', 'CoolerMaster MasterBox'];
const OEM_MODELS = ['Dell OptiPlex 7080', 'HP EliteDesk 800 G6', 'Lenovo ThinkCentre M720q', 'Dell XPS 8940', 'HP Omen 30L'];
const CONDITIONS = ['Brand new sealed', 'Open box', 'Manufacturer refurbished', 'Used - excellent', 'Used - good', 'For parts or not working, no POST'];
const FAULT_TITLES = ['No POST - for parts', 'Untested, no display output', 'Water damage, powers on', 'Missing GPU, no boot'];

const GPU_PARTS_IMG = 'https://images.unsplash.com/photo-1591488320449-011701bb6704?w=800';
const CPU_PARTS_IMG = 'https://images.unsplash.com/photo-1555617981-dac3880eac6e?w=800';
const PC_IMG = 'https://images.unsplash.com/photo-1587202372634-32705e3bf49c?w=800';
const MOBO_IMG = 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=800';

function pick<T>(rnd: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rnd() * arr.length)]!;
}

export interface FixtureOptions {
  providerId: string;
  providerName: string;
  kind: 'pc' | 'part';
  category?: string;
  query?: string;
  count: number;
  currency?: string;
  /** simulates provider-specific behaviour for the demo status rail */
  behavior?: 'normal' | 'slow' | 'flaky' | 'empty' | 'error' | 'needs_credentials';
}

export function generateFixtureListings(opts: FixtureOptions): RawListing[] {
  const seed = hashSeed(`${opts.providerId}:${opts.query ?? ''}:${opts.category ?? ''}`);
  const rnd = seededRandom(seed);
  const currency = opts.currency ?? 'USD';
  const items: RawListing[] = [];

  for (let i = 0; i < opts.count; i++) {
    const isBroken = rnd() < 0.08;
    const cpu = pick(rnd, CPUS_DESKTOP);
    const gpu = pick(rnd, GPUS_DESKTOP);
    const ram = pick(rnd, RAM);
    const storage = pick(rnd, STORAGE);
    const condition = isBroken ? pick(rnd, FAULT_TITLES) : pick(rnd, CONDITIONS);
    const basePrice = 150 + rnd() * 1600;
    const price = isBroken ? basePrice * 0.35 : basePrice;
    const discount = rnd() < 0.25 ? Math.round(5 + rnd() * 30) : 0;
    const original = discount ? price / (1 - discount / 100) : undefined;

    let title: string;
    let images: string[];
    if (opts.kind === 'pc') {
      const useOem = rnd() < 0.4;
      const chassis = useOem ? pick(rnd, OEM_MODELS) : pick(rnd, CASES);
      title = useOem
        ? `${chassis} - ${cpu}, ${ram}GB RAM, ${storage}${rnd() < 0.5 ? `, ${gpu}` : ''} - ${condition}`
        : `Gaming PC - ${cpu} / ${gpu} / ${ram}GB DDR4 / ${storage} - ${condition}`;
      images = [PC_IMG];
    } else {
      switch (opts.category) {
        case 'gpu': title = `${gpu} ${pick(rnd, ['', 'FE', 'OC', 'Gaming X', 'TUF', 'Ventus'])} Graphics Card - ${condition}`.trim(); images = [GPU_PARTS_IMG]; break;
        case 'cpu': title = `${cpu} Processor ${rnd() < 0.3 ? 'w/ cooler' : ''} - ${condition}`.trim(); images = [CPU_PARTS_IMG]; break;
        case 'motherboard': title = `${pick(rnd, ['ASUS ROG', 'MSI MAG', 'Gigabyte Aorus', 'ASRock'])} ${pick(rnd, ['B550', 'X570', 'Z690', 'B650'])} Motherboard - ${condition}`; images = [MOBO_IMG]; break;
        case 'memory': {
          const moduleGB = pick(rnd, [4, 8, 16, 32]);
          const memory = /\bddr5\b/i.test(opts.query ?? '') || rnd() < 0.5 ? 'DDR5 4800MHz' : 'DDR4 3200MHz';
          title = `${moduleGB * 2}GB (2x${moduleGB}GB) ${memory} RAM Kit - ${condition}`;
          images = [CPU_PARTS_IMG];
          break;
        }
        case 'storage': title = `${pick(rnd, ['Samsung 970 EVO', 'WD Black SN850', 'Crucial MX500', 'Seagate Barracuda'])} ${pick(rnd, ['500GB', '1TB', '2TB'])} ${pick(rnd, ['NVMe SSD', 'SATA SSD', 'HDD'])} - ${condition}`; images = [CPU_PARTS_IMG]; break;
        case 'psu': title = `${pick(rnd, [550, 650, 750, 850, 1000])}W ${pick(rnd, ['80+ Gold', '80+ Bronze', '80+ Platinum'])} Modular PSU - ${condition}`; images = [CPU_PARTS_IMG]; break;
        default: title = `${opts.category ?? 'PC Part'} - ${condition}`; images = [CPU_PARTS_IMG];
      }
    }

    const listingType = rnd() < 0.15 ? 'auction' : rnd() < 0.1 ? 'best_offer' : 'fixed';
    const freeShipping = rnd() < 0.4;
    items.push({
      externalId: `${opts.providerId}-${i}-${seed}`,
      url: `https://example-${opts.providerId}.invalid/item/${seed}-${i}`,
      title,
      description: `${title}. Ships fast. ${rnd() < 0.5 ? 'Local pickup available.' : ''}`,
      images,
      price: Math.round(price * 100) / 100,
      originalPrice: original ? Math.round(original * 100) / 100 : undefined,
      currency,
      condition,
      listingType,
      auction: listingType === 'auction' ? { bids: Math.floor(rnd() * 20), endsAt: new Date(Date.now() + rnd() * 86400_000 * 3).toISOString() } : undefined,
      freeShipping,
      shippingCost: freeShipping ? 0 : Math.round(rnd() * 25 * 100) / 100,
      seller: {
        name: `${opts.providerName} Seller ${Math.floor(rnd() * 500)}`,
        type: rnd() < 0.3 ? 'business' : rnd() < 0.1 ? 'refurbisher' : 'private',
        ratingRaw: 85 + rnd() * 15,
        ratingCount: Math.floor(rnd() * 3000),
      },
      location: { country: pick(rnd, ['US', 'GB', 'DE', 'CA', 'AU']) },
      postedAt: new Date(Date.now() - rnd() * 30 * 86400_000).toISOString(),
      quantity: 1,
    });
  }
  return items;
}

/** Simulated latency/failure so the status rail has something real to show. */
export async function simulateNetwork(behavior: FixtureOptions['behavior'] = 'normal', signal?: AbortSignal): Promise<void> {
  const delay = behavior === 'slow' ? 4000 + Math.random() * 6000 : 150 + Math.random() * 900;
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, delay);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  if (behavior === 'error') throw new Error('simulated provider failure');
  if (behavior === 'flaky' && Math.random() < 0.5) throw new Error('simulated flaky timeout');
}
