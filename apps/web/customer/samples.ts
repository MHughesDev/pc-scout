// Local, fictional US examples only. Values are integer cents. Shipping is per order.
export type Scenario = 'memory' | 'graphics';
export interface Offer {
  seller: string;
  unit: number;
  shipping: number | null;
  bulkUnit?: number;
  mismatch?: string;
  bid?: boolean;
}

export const samples: Record<Scenario, { name: string; spec: string; offers: Offer[] }> = {
  memory: {
    name: '32 GB DDR5 kit',
    spec: '2 × 16 GB · 6000 MT/s · New',
    offers: [
      { seller: 'Northline', unit: 8200, shipping: 800 },
      { seller: 'Vertex', unit: 9200, shipping: 0, bulkUnit: 8500 },
      { seller: 'Arc Supply', unit: 7600, shipping: null },
      { seller: 'Frame Parts', unit: 7500, shipping: 0, mismatch: 'One 32 GB module instead of two 16 GB modules.' },
      { seller: 'Circuit Lots', unit: 5500, shipping: null, bid: true },
    ],
  },
  graphics: {
    name: '16 GB graphics card',
    spec: 'Dual fan · 245 mm · New',
    offers: [
      { seller: 'Atlas Supply', unit: 38900, shipping: 0 },
      { seller: 'Port One', unit: 37900, shipping: 1400 },
      { seller: 'Summit', unit: 34800, shipping: null },
      { seller: 'Lakeside', unit: 31900, shipping: 900, mismatch: 'The card has 8 GB of memory. This build needs 16 GB.' },
    ],
  },
};

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (cents: number) => usd.format(cents / 100);

export function compare(scenario: Scenario, quantity: number) {
  return samples[scenario].offers.map(offer => {
    const { shipping, bid, mismatch, bulkUnit } = offer;
    const unit = quantity >= 2 && bulkUnit !== undefined ? bulkUnit : offer.unit;
    const subtotal = unit * quantity;
    const tax = shipping === null || bid ? null : Math.round((subtotal + shipping) * 8 / 100);
    const total = shipping === null || tax === null || mismatch ? null : subtotal + shipping + tax;
    const reason = mismatch ? 'Different part' : bid ? 'Auction bid' : total === null ? 'Missing costs' : 'Delivered';
    return { ...offer, quantity, unit, subtotal, tax, total, reason, scenario };
  }).sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity));
}
export type Quote = ReturnType<typeof compare>[number];
