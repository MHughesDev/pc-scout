import { loadStorage } from '../storage/store.js';

type Cell = { date: string; tb: number; price: number };

// Scope overlap to a reproducible pair of publications. A same-day tier is never an SKU match.
export function bundledOverlap(cells: Cell[], load = () => loadStorage(null)) {
  const prices = new Map(cells.map(r => [r.date + '/' + r.tb, r.price]));
  const shared = new Set<string>(), amazon = new Set<string>();
  let sameAsk = 0;
  try {
    const { meta, rows } = load();
    for (const row of rows) {
      if (row.category !== 'hdd') continue;
      const key = row.date + '/' + row.gb / 1000;
      if (!prices.has(key)) continue;
      shared.add(key);
      if (row.seller === 'Amazon') {
        amazon.add(key);
        if (prices.get(key) === row.cents) sameAsk++;
      }
    }
    return { storageDigest: meta.digest, storageCutoff: meta.through, shared: shared.size, amazon: amazon.size, sameAsk };
  } catch {
    // A damaged reference archive cannot establish either zero overlap or a missing index.
    return null;
  }
}
