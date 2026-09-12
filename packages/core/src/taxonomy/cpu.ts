/**
 * CPU lexicon.
 *
 * Enumerating every SKU ever shipped is a losing game, so this is a hybrid:
 * a curated table of the SKUs that actually show up in listings (for exact
 * core/thread/socket data), plus derivation rules that infer generation,
 * socket, segment and rough core count for anything not in the table. The
 * parser always prefers the table.
 */

export type CpuBrand = 'Intel' | 'AMD' | 'Apple' | 'Other';

export interface CpuModel {
  id: string;
  name: string;
  brand: CpuBrand;
  family: string;      // "Core i7", "Ryzen 7", "Xeon E5", "Apple M2"
  gen?: number;        // Intel generation / Ryzen series digit
  cores?: number;
  threads?: number;
  socket?: string;
  tdp?: number;
  igpu?: boolean;
  unlocked?: boolean;
  mobile?: boolean;
  segment: 'consumer' | 'hedt' | 'server' | 'mobile' | 'embedded';
  year?: number;
  tier?: number;       // 0..100 rough multi-thread index, flagship desktop = 100
}

const c = (
  name: string, brand: CpuBrand, family: string,
  o: Partial<CpuModel> & { cores?: number; threads?: number } = {},
): CpuModel => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  name, brand, family, segment: 'consumer', ...o,
});

/** Curated SKUs. Covers the overwhelming majority of real listings. */
export const CPU_SKUS: CpuModel[] = [
  // ── Intel Core, 14th/13th/12th gen (LGA1700) ─────────────────────────────
  c('i9-14900K', 'Intel', 'Core i9', { gen: 14, cores: 24, threads: 32, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2023, tier: 96 }),
  c('i9-14900KF', 'Intel', 'Core i9', { gen: 14, cores: 24, threads: 32, socket: 'LGA1700', tdp: 125, unlocked: true, year: 2023, tier: 96 }),
  c('i7-14700K', 'Intel', 'Core i7', { gen: 14, cores: 20, threads: 28, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2023, tier: 88 }),
  c('i5-14600K', 'Intel', 'Core i5', { gen: 14, cores: 14, threads: 20, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2023, tier: 72 }),
  c('i5-14400', 'Intel', 'Core i5', { gen: 14, cores: 10, threads: 16, socket: 'LGA1700', tdp: 65, igpu: true, year: 2024, tier: 58 }),
  c('i9-13900K', 'Intel', 'Core i9', { gen: 13, cores: 24, threads: 32, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2022, tier: 94 }),
  c('i9-13900KF', 'Intel', 'Core i9', { gen: 13, cores: 24, threads: 32, socket: 'LGA1700', tdp: 125, unlocked: true, year: 2022, tier: 94 }),
  c('i7-13700K', 'Intel', 'Core i7', { gen: 13, cores: 16, threads: 24, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2022, tier: 82 }),
  c('i7-13700', 'Intel', 'Core i7', { gen: 13, cores: 16, threads: 24, socket: 'LGA1700', tdp: 65, igpu: true, year: 2023, tier: 78 }),
  c('i5-13600K', 'Intel', 'Core i5', { gen: 13, cores: 14, threads: 20, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2022, tier: 70 }),
  c('i5-13400', 'Intel', 'Core i5', { gen: 13, cores: 10, threads: 16, socket: 'LGA1700', tdp: 65, igpu: true, year: 2023, tier: 56 }),
  c('i9-12900K', 'Intel', 'Core i9', { gen: 12, cores: 16, threads: 24, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2021, tier: 80 }),
  c('i7-12700K', 'Intel', 'Core i7', { gen: 12, cores: 12, threads: 20, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2021, tier: 70 }),
  c('i5-12600K', 'Intel', 'Core i5', { gen: 12, cores: 10, threads: 16, socket: 'LGA1700', tdp: 125, igpu: true, unlocked: true, year: 2021, tier: 60 }),
  c('i5-12400', 'Intel', 'Core i5', { gen: 12, cores: 6, threads: 12, socket: 'LGA1700', tdp: 65, igpu: true, year: 2022, tier: 48 }),
  c('i5-12400F', 'Intel', 'Core i5', { gen: 12, cores: 6, threads: 12, socket: 'LGA1700', tdp: 65, year: 2022, tier: 48 }),
  c('i3-12100F', 'Intel', 'Core i3', { gen: 12, cores: 4, threads: 8, socket: 'LGA1700', tdp: 58, year: 2022, tier: 32 }),
  // ── Intel Core Ultra (LGA1851 / mobile) ──────────────────────────────────
  c('Core Ultra 9 285K', 'Intel', 'Core Ultra 9', { gen: 15, cores: 24, threads: 24, socket: 'LGA1851', tdp: 125, igpu: true, unlocked: true, year: 2024, tier: 95 }),
  c('Core Ultra 7 265K', 'Intel', 'Core Ultra 7', { gen: 15, cores: 20, threads: 20, socket: 'LGA1851', tdp: 125, igpu: true, unlocked: true, year: 2024, tier: 86 }),
  c('Core Ultra 5 245K', 'Intel', 'Core Ultra 5', { gen: 15, cores: 14, threads: 14, socket: 'LGA1851', tdp: 125, igpu: true, unlocked: true, year: 2024, tier: 70 }),
  c('Core Ultra 7 155H', 'Intel', 'Core Ultra 7', { gen: 14, cores: 16, threads: 22, tdp: 28, igpu: true, mobile: true, segment: 'mobile', year: 2023, tier: 58 }),
  // ── Intel 11th/10th gen (LGA1200) ────────────────────────────────────────
  c('i9-11900K', 'Intel', 'Core i9', { gen: 11, cores: 8, threads: 16, socket: 'LGA1200', tdp: 125, igpu: true, unlocked: true, year: 2021, tier: 58 }),
  c('i7-11700K', 'Intel', 'Core i7', { gen: 11, cores: 8, threads: 16, socket: 'LGA1200', tdp: 125, igpu: true, unlocked: true, year: 2021, tier: 55 }),
  c('i5-11400', 'Intel', 'Core i5', { gen: 11, cores: 6, threads: 12, socket: 'LGA1200', tdp: 65, igpu: true, year: 2021, tier: 44 }),
  c('i9-10900K', 'Intel', 'Core i9', { gen: 10, cores: 10, threads: 20, socket: 'LGA1200', tdp: 125, igpu: true, unlocked: true, year: 2020, tier: 57 }),
  c('i7-10700K', 'Intel', 'Core i7', { gen: 10, cores: 8, threads: 16, socket: 'LGA1200', tdp: 125, igpu: true, unlocked: true, year: 2020, tier: 50 }),
  c('i7-10700', 'Intel', 'Core i7', { gen: 10, cores: 8, threads: 16, socket: 'LGA1200', tdp: 65, igpu: true, year: 2020, tier: 47 }),
  c('i5-10400', 'Intel', 'Core i5', { gen: 10, cores: 6, threads: 12, socket: 'LGA1200', tdp: 65, igpu: true, year: 2020, tier: 40 }),
  // ── Intel 9th/8th gen (LGA1151-2) ────────────────────────────────────────
  c('i9-9900K', 'Intel', 'Core i9', { gen: 9, cores: 8, threads: 16, socket: 'LGA1151-2', tdp: 95, igpu: true, unlocked: true, year: 2018, tier: 48 }),
  c('i7-9700K', 'Intel', 'Core i7', { gen: 9, cores: 8, threads: 8, socket: 'LGA1151-2', tdp: 95, igpu: true, unlocked: true, year: 2018, tier: 40 }),
  c('i7-9700', 'Intel', 'Core i7', { gen: 9, cores: 8, threads: 8, socket: 'LGA1151-2', tdp: 65, igpu: true, year: 2019, tier: 38 }),
  c('i5-9600K', 'Intel', 'Core i5', { gen: 9, cores: 6, threads: 6, socket: 'LGA1151-2', tdp: 95, igpu: true, unlocked: true, year: 2018, tier: 32 }),
  c('i5-9400F', 'Intel', 'Core i5', { gen: 9, cores: 6, threads: 6, socket: 'LGA1151-2', tdp: 65, year: 2019, tier: 29 }),
  c('i7-8700K', 'Intel', 'Core i7', { gen: 8, cores: 6, threads: 12, socket: 'LGA1151-2', tdp: 95, igpu: true, unlocked: true, year: 2017, tier: 37 }),
  c('i7-8700', 'Intel', 'Core i7', { gen: 8, cores: 6, threads: 12, socket: 'LGA1151-2', tdp: 65, igpu: true, year: 2017, tier: 35 }),
  c('i5-8500', 'Intel', 'Core i5', { gen: 8, cores: 6, threads: 6, socket: 'LGA1151-2', tdp: 65, igpu: true, year: 2018, tier: 26 }),
  c('i5-8400', 'Intel', 'Core i5', { gen: 8, cores: 6, threads: 6, socket: 'LGA1151-2', tdp: 65, igpu: true, year: 2017, tier: 25 }),
  // ── Intel 7th/6th and older ──────────────────────────────────────────────
  c('i7-7700K', 'Intel', 'Core i7', { gen: 7, cores: 4, threads: 8, socket: 'LGA1151', tdp: 91, igpu: true, unlocked: true, year: 2017, tier: 24 }),
  c('i7-6700K', 'Intel', 'Core i7', { gen: 6, cores: 4, threads: 8, socket: 'LGA1151', tdp: 91, igpu: true, unlocked: true, year: 2015, tier: 22 }),
  c('i5-6500', 'Intel', 'Core i5', { gen: 6, cores: 4, threads: 4, socket: 'LGA1151', tdp: 65, igpu: true, year: 2015, tier: 15 }),
  c('i7-4790K', 'Intel', 'Core i7', { gen: 4, cores: 4, threads: 8, socket: 'LGA1150', tdp: 88, igpu: true, unlocked: true, year: 2014, tier: 18 }),
  c('i7-4770', 'Intel', 'Core i7', { gen: 4, cores: 4, threads: 8, socket: 'LGA1150', tdp: 84, igpu: true, year: 2013, tier: 16 }),
  c('i5-4590', 'Intel', 'Core i5', { gen: 4, cores: 4, threads: 4, socket: 'LGA1150', tdp: 84, igpu: true, year: 2014, tier: 11 }),
  c('i7-3770', 'Intel', 'Core i7', { gen: 3, cores: 4, threads: 8, socket: 'LGA1155', tdp: 77, igpu: true, year: 2012, tier: 14 }),
  c('i5-3570K', 'Intel', 'Core i5', { gen: 3, cores: 4, threads: 4, socket: 'LGA1155', tdp: 77, igpu: true, unlocked: true, year: 2012, tier: 10 }),
  c('i7-2600K', 'Intel', 'Core i7', { gen: 2, cores: 4, threads: 8, socket: 'LGA1155', tdp: 95, igpu: true, unlocked: true, year: 2011, tier: 12 }),
  // ── Intel HEDT / Xeon ────────────────────────────────────────────────────
  c('i9-10980XE', 'Intel', 'Core i9', { gen: 10, cores: 18, threads: 36, socket: 'LGA2066', tdp: 165, unlocked: true, segment: 'hedt', year: 2019, tier: 72 }),
  c('i9-7900X', 'Intel', 'Core i9', { gen: 7, cores: 10, threads: 20, socket: 'LGA2066', tdp: 140, unlocked: true, segment: 'hedt', year: 2017, tier: 50 }),
  c('Xeon E5-2690 v4', 'Intel', 'Xeon E5', { cores: 14, threads: 28, socket: 'LGA2011-3', tdp: 135, segment: 'server', year: 2016, tier: 45 }),
  c('Xeon E5-2680 v4', 'Intel', 'Xeon E5', { cores: 14, threads: 28, socket: 'LGA2011-3', tdp: 120, segment: 'server', year: 2016, tier: 43 }),
  c('Xeon E5-2670 v3', 'Intel', 'Xeon E5', { cores: 12, threads: 24, socket: 'LGA2011-3', tdp: 120, segment: 'server', year: 2014, tier: 36 }),
  c('Xeon E5-2680 v3', 'Intel', 'Xeon E5', { cores: 12, threads: 24, socket: 'LGA2011-3', tdp: 120, segment: 'server', year: 2014, tier: 37 }),
  c('Xeon E5-2670', 'Intel', 'Xeon E5', { cores: 8, threads: 16, socket: 'LGA2011', tdp: 115, segment: 'server', year: 2012, tier: 24 }),
  c('Xeon E3-1230 v3', 'Intel', 'Xeon E3', { cores: 4, threads: 8, socket: 'LGA1150', tdp: 80, segment: 'server', year: 2013, tier: 15 }),
  c('Xeon Gold 6248', 'Intel', 'Xeon Gold', { cores: 20, threads: 40, socket: 'LGA3647', tdp: 150, segment: 'server', year: 2019, tier: 64 }),
  c('Xeon Silver 4210', 'Intel', 'Xeon Silver', { cores: 10, threads: 20, socket: 'LGA3647', tdp: 85, segment: 'server', year: 2019, tier: 34 }),
  c('Xeon W-2145', 'Intel', 'Xeon W', { cores: 8, threads: 16, socket: 'LGA2066', tdp: 140, segment: 'server', year: 2017, tier: 40 }),
  // ── AMD Ryzen 9000 / 7000 (AM5) ──────────────────────────────────────────
  c('Ryzen 9 9950X', 'AMD', 'Ryzen 9', { gen: 9, cores: 16, threads: 32, socket: 'AM5', tdp: 170, igpu: true, unlocked: true, year: 2024, tier: 100 }),
  c('Ryzen 9 9900X', 'AMD', 'Ryzen 9', { gen: 9, cores: 12, threads: 24, socket: 'AM5', tdp: 120, igpu: true, unlocked: true, year: 2024, tier: 88 }),
  c('Ryzen 7 9800X3D', 'AMD', 'Ryzen 7', { gen: 9, cores: 8, threads: 16, socket: 'AM5', tdp: 120, igpu: true, unlocked: true, year: 2024, tier: 74 }),
  c('Ryzen 7 9700X', 'AMD', 'Ryzen 7', { gen: 9, cores: 8, threads: 16, socket: 'AM5', tdp: 65, igpu: true, unlocked: true, year: 2024, tier: 70 }),
  c('Ryzen 5 9600X', 'AMD', 'Ryzen 5', { gen: 9, cores: 6, threads: 12, socket: 'AM5', tdp: 65, igpu: true, unlocked: true, year: 2024, tier: 58 }),
  c('Ryzen 9 7950X3D', 'AMD', 'Ryzen 9', { gen: 7, cores: 16, threads: 32, socket: 'AM5', tdp: 120, igpu: true, unlocked: true, year: 2023, tier: 94 }),
  c('Ryzen 9 7950X', 'AMD', 'Ryzen 9', { gen: 7, cores: 16, threads: 32, socket: 'AM5', tdp: 170, igpu: true, unlocked: true, year: 2022, tier: 93 }),
  c('Ryzen 9 7900X', 'AMD', 'Ryzen 9', { gen: 7, cores: 12, threads: 24, socket: 'AM5', tdp: 170, igpu: true, unlocked: true, year: 2022, tier: 82 }),
  c('Ryzen 7 7800X3D', 'AMD', 'Ryzen 7', { gen: 7, cores: 8, threads: 16, socket: 'AM5', tdp: 120, igpu: true, unlocked: true, year: 2023, tier: 68 }),
  c('Ryzen 7 7700X', 'AMD', 'Ryzen 7', { gen: 7, cores: 8, threads: 16, socket: 'AM5', tdp: 105, igpu: true, unlocked: true, year: 2022, tier: 66 }),
  c('Ryzen 5 7600X', 'AMD', 'Ryzen 5', { gen: 7, cores: 6, threads: 12, socket: 'AM5', tdp: 105, igpu: true, unlocked: true, year: 2022, tier: 55 }),
  c('Ryzen 5 7600', 'AMD', 'Ryzen 5', { gen: 7, cores: 6, threads: 12, socket: 'AM5', tdp: 65, igpu: true, year: 2023, tier: 53 }),
  // ── AMD Ryzen 5000 / 3000 (AM4) ──────────────────────────────────────────
  c('Ryzen 9 5950X', 'AMD', 'Ryzen 9', { gen: 5, cores: 16, threads: 32, socket: 'AM4', tdp: 105, unlocked: true, year: 2020, tier: 76 }),
  c('Ryzen 9 5900X', 'AMD', 'Ryzen 9', { gen: 5, cores: 12, threads: 24, socket: 'AM4', tdp: 105, unlocked: true, year: 2020, tier: 66 }),
  c('Ryzen 7 5800X3D', 'AMD', 'Ryzen 7', { gen: 5, cores: 8, threads: 16, socket: 'AM4', tdp: 105, unlocked: true, year: 2022, tier: 54 }),
  c('Ryzen 7 5800X', 'AMD', 'Ryzen 7', { gen: 5, cores: 8, threads: 16, socket: 'AM4', tdp: 105, unlocked: true, year: 2020, tier: 52 }),
  c('Ryzen 7 5700X', 'AMD', 'Ryzen 7', { gen: 5, cores: 8, threads: 16, socket: 'AM4', tdp: 65, unlocked: true, year: 2022, tier: 50 }),
  c('Ryzen 7 5700G', 'AMD', 'Ryzen 7', { gen: 5, cores: 8, threads: 16, socket: 'AM4', tdp: 65, igpu: true, unlocked: true, year: 2021, tier: 46 }),
  c('Ryzen 5 5600X', 'AMD', 'Ryzen 5', { gen: 5, cores: 6, threads: 12, socket: 'AM4', tdp: 65, unlocked: true, year: 2020, tier: 42 }),
  c('Ryzen 5 5600', 'AMD', 'Ryzen 5', { gen: 5, cores: 6, threads: 12, socket: 'AM4', tdp: 65, unlocked: true, year: 2022, tier: 41 }),
  c('Ryzen 5 5600G', 'AMD', 'Ryzen 5', { gen: 5, cores: 6, threads: 12, socket: 'AM4', tdp: 65, igpu: true, unlocked: true, year: 2021, tier: 38 }),
  c('Ryzen 9 3900X', 'AMD', 'Ryzen 9', { gen: 3, cores: 12, threads: 24, socket: 'AM4', tdp: 105, unlocked: true, year: 2019, tier: 56 }),
  c('Ryzen 7 3700X', 'AMD', 'Ryzen 7', { gen: 3, cores: 8, threads: 16, socket: 'AM4', tdp: 65, unlocked: true, year: 2019, tier: 44 }),
  c('Ryzen 5 3600', 'AMD', 'Ryzen 5', { gen: 3, cores: 6, threads: 12, socket: 'AM4', tdp: 65, unlocked: true, year: 2019, tier: 35 }),
  c('Ryzen 5 3600X', 'AMD', 'Ryzen 5', { gen: 3, cores: 6, threads: 12, socket: 'AM4', tdp: 95, unlocked: true, year: 2019, tier: 36 }),
  c('Ryzen 5 2600', 'AMD', 'Ryzen 5', { gen: 2, cores: 6, threads: 12, socket: 'AM4', tdp: 65, unlocked: true, year: 2018, tier: 26 }),
  c('Ryzen 7 2700X', 'AMD', 'Ryzen 7', { gen: 2, cores: 8, threads: 16, socket: 'AM4', tdp: 105, unlocked: true, year: 2018, tier: 34 }),
  c('Ryzen 7 1700', 'AMD', 'Ryzen 7', { gen: 1, cores: 8, threads: 16, socket: 'AM4', tdp: 65, unlocked: true, year: 2017, tier: 28 }),
  // ── AMD HEDT / server / legacy ───────────────────────────────────────────
  c('Threadripper 3970X', 'AMD', 'Threadripper', { cores: 32, threads: 64, socket: 'sTRX4', tdp: 280, unlocked: true, segment: 'hedt', year: 2019, tier: 98 }),
  c('Threadripper 3960X', 'AMD', 'Threadripper', { cores: 24, threads: 48, socket: 'sTRX4', tdp: 280, unlocked: true, segment: 'hedt', year: 2019, tier: 90 }),
  c('Threadripper 2950X', 'AMD', 'Threadripper', { cores: 16, threads: 32, socket: 'TR4', tdp: 180, unlocked: true, segment: 'hedt', year: 2018, tier: 62 }),
  c('Threadripper 1950X', 'AMD', 'Threadripper', { cores: 16, threads: 32, socket: 'TR4', tdp: 180, unlocked: true, segment: 'hedt', year: 2017, tier: 55 }),
  c('EPYC 7402', 'AMD', 'EPYC', { cores: 24, threads: 48, socket: 'SP3', tdp: 180, segment: 'server', year: 2019, tier: 72 }),
  c('EPYC 7302', 'AMD', 'EPYC', { cores: 16, threads: 32, socket: 'SP3', tdp: 155, segment: 'server', year: 2019, tier: 58 }),
  c('FX-8350', 'AMD', 'FX', { cores: 8, threads: 8, socket: 'AM3+', tdp: 125, unlocked: true, year: 2012, tier: 9 }),
  c('FX-6300', 'AMD', 'FX', { cores: 6, threads: 6, socket: 'AM3+', tdp: 95, unlocked: true, year: 2012, tier: 6 }),
  // ── Apple silicon ────────────────────────────────────────────────────────
  c('Apple M4 Max', 'Apple', 'Apple M4', { cores: 16, threads: 16, igpu: true, segment: 'consumer', year: 2024, tier: 92 }),
  c('Apple M4 Pro', 'Apple', 'Apple M4', { cores: 14, threads: 14, igpu: true, segment: 'consumer', year: 2024, tier: 80 }),
  c('Apple M4', 'Apple', 'Apple M4', { cores: 10, threads: 10, igpu: true, segment: 'consumer', year: 2024, tier: 62 }),
  c('Apple M3 Max', 'Apple', 'Apple M3', { cores: 16, threads: 16, igpu: true, segment: 'consumer', year: 2023, tier: 84 }),
  c('Apple M3 Pro', 'Apple', 'Apple M3', { cores: 12, threads: 12, igpu: true, segment: 'consumer', year: 2023, tier: 68 }),
  c('Apple M3', 'Apple', 'Apple M3', { cores: 8, threads: 8, igpu: true, segment: 'consumer', year: 2023, tier: 55 }),
  c('Apple M2 Max', 'Apple', 'Apple M2', { cores: 12, threads: 12, igpu: true, segment: 'consumer', year: 2023, tier: 72 }),
  c('Apple M2 Pro', 'Apple', 'Apple M2', { cores: 12, threads: 12, igpu: true, segment: 'consumer', year: 2023, tier: 64 }),
  c('Apple M2', 'Apple', 'Apple M2', { cores: 8, threads: 8, igpu: true, segment: 'consumer', year: 2022, tier: 48 }),
  c('Apple M1 Max', 'Apple', 'Apple M1', { cores: 10, threads: 10, igpu: true, segment: 'consumer', year: 2021, tier: 60 }),
  c('Apple M1 Pro', 'Apple', 'Apple M1', { cores: 10, threads: 10, igpu: true, segment: 'consumer', year: 2021, tier: 56 }),
  c('Apple M1', 'Apple', 'Apple M1', { cores: 8, threads: 8, igpu: true, segment: 'consumer', year: 2020, tier: 40 }),
];

export const CPU_BY_ID = new Map(CPU_SKUS.map((m) => [m.id, m]));

export const CPU_FAMILIES = [
  'Core i3', 'Core i5', 'Core i7', 'Core i9',
  'Core Ultra 5', 'Core Ultra 7', 'Core Ultra 9',
  'Pentium', 'Celeron', 'Xeon E3', 'Xeon E5', 'Xeon W', 'Xeon Gold', 'Xeon Silver', 'Xeon Scalable',
  'Ryzen 3', 'Ryzen 5', 'Ryzen 7', 'Ryzen 9', 'Threadripper', 'EPYC', 'Athlon', 'FX', 'Phenom',
  'Apple M1', 'Apple M2', 'Apple M3', 'Apple M4',
] as const;

export const SOCKETS = [
  'AM5', 'AM4', 'AM3+', 'AM3', 'FM2+', 'sTR5', 'sWRX8', 'sTRX4', 'TR4', 'SP3', 'SP5',
  'LGA1851', 'LGA1700', 'LGA1200', 'LGA1151-2', 'LGA1151', 'LGA1150', 'LGA1155', 'LGA1156',
  'LGA2066', 'LGA2011-3', 'LGA2011', 'LGA3647', 'LGA4189', 'LGA1366', 'LGA775',
] as const;
export type Socket = (typeof SOCKETS)[number];

/** Intel desktop generation → socket. */
const INTEL_GEN_SOCKET: Record<number, string> = {
  2: 'LGA1155', 3: 'LGA1155', 4: 'LGA1150', 5: 'LGA1150', 6: 'LGA1151', 7: 'LGA1151',
  8: 'LGA1151-2', 9: 'LGA1151-2', 10: 'LGA1200', 11: 'LGA1200',
  12: 'LGA1700', 13: 'LGA1700', 14: 'LGA1700', 15: 'LGA1851',
};

/** Ryzen series digit → socket. 4000-series desktop APUs stayed on AM4. */
const RYZEN_GEN_SOCKET: Record<number, string> = {
  1: 'AM4', 2: 'AM4', 3: 'AM4', 4: 'AM4', 5: 'AM4', 7: 'AM5', 8: 'AM5', 9: 'AM5',
};

/** Typical core counts when the exact SKU is unknown. */
const FAMILY_DEFAULT_CORES: Record<string, [cores: number, smt: boolean]> = {
  'Core i3': [4, true], 'Core i5': [6, false], 'Core i7': [8, true], 'Core i9': [10, true],
  'Core Ultra 5': [14, false], 'Core Ultra 7': [20, false], 'Core Ultra 9': [24, false],
  Pentium: [2, true], Celeron: [2, false], Athlon: [2, true],
  'Ryzen 3': [4, true], 'Ryzen 5': [6, true], 'Ryzen 7': [8, true], 'Ryzen 9': [12, true],
  Threadripper: [16, true], EPYC: [16, true], FX: [8, false], Phenom: [4, false],
};

export interface CpuMatch extends Partial<CpuModel> {
  name: string;
  brand: CpuBrand;
  family: string;
  /** true when resolved from CPU_SKUS rather than derived by rule. */
  exact: boolean;
}

const RE_INTEL_CORE = /\b(?:intel\s*)?(?:core\s*)?(i[3579])[\s-]?(\d{3,5})([a-z]{0,3})\b/i;
const RE_INTEL_ULTRA = /\b(?:intel\s*)?core\s*ultra\s*([579])\s*(\d{3})([a-z]{0,3})\b/i;
const RE_RYZEN = /\b(?:amd\s*)?ryzen\s*([3579])\s*(?:pro\s*)?(\d{4})\s*([a-z0-9]{0,4})\b/i;
const RE_THREADRIPPER = /\b(?:amd\s*)?(?:ryzen\s*)?threadripper\s*(?:pro\s*)?(\d{4})\s*([a-z]{0,3})\b/i;
const RE_EPYC = /\b(?:amd\s*)?epyc\s*(\d{4})([a-z]?)\b/i;
const RE_XEON = /\b(?:intel\s*)?xeon\s*(e[357]|w|gold|silver|bronze|platinum)?[\s-]*([0-9]{4}[a-z]?(?:\s*v[2-6])?)?\b/i;
const RE_APPLE = /\b(?:apple\s*)?(m[1-4])\s*(pro|max|ultra)?\b/i;
const RE_LEGACY_AMD = /\b(fx)[\s-]?(\d{4})\b|\b(phenom\s*(?:ii)?\s*x\d)\b|\b(athlon\s*(?:ii)?\s*(?:x\d)?\s*\d{3,4})\b/i;
const RE_PENTIUM_CELERON = /\b(pentium|celeron)\s*(?:gold\s*|silver\s*)?([a-z]?\d{3,4}[a-z]?)?\b/i;

const MOBILE_SUFFIX = /^(h[kxq]?|u|p|hs|hx|y|g[1-7]|e)$/i;

function intelGenFromModel(model: string): number | undefined {
  if (model.length >= 5) return Number(model.slice(0, 2));
  if (model.length === 4) return Number(model[0]);
  return undefined;
}

/** Resolve a CPU from arbitrary text. Table hit wins; otherwise derive. */
export function findCpu(text: string): CpuMatch | null {
  // Exact SKU table first — longest names first so "9800X3D" beats "9800X".
  const lower = text.toLowerCase();
  let best: CpuModel | null = null;
  for (const sku of CPU_SKUS) {
    const needle = sku.name.toLowerCase();
    const compact = needle.replace(/[\s-]/g, '');
    const hay = lower.replace(/[\s-]/g, '');
    if (lower.includes(needle) || hay.includes(compact)) {
      if (!best || sku.name.length > best.name.length) best = sku;
    }
  }
  if (best) return { ...best, exact: true };

  let m: RegExpMatchArray | null;

  if ((m = text.match(RE_INTEL_ULTRA))) {
    const [, tierDigit = '5', model = '', suffix = ''] = m;
    const gen = model.startsWith('2') ? 15 : 14;
    return derive(`Core Ultra ${tierDigit} ${model}${suffix.toUpperCase()}`, 'Intel', `Core Ultra ${tierDigit}`, {
      gen, socket: INTEL_GEN_SOCKET[gen], unlocked: /k/i.test(suffix),
      mobile: MOBILE_SUFFIX.test(suffix), igpu: true,
    });
  }

  if ((m = text.match(RE_INTEL_CORE))) {
    const [, tierDigit = 'i5', model = '', suffix = ''] = m;
    const gen = intelGenFromModel(model);
    const family = `Core ${tierDigit.toLowerCase()}`;
    const mobile = MOBILE_SUFFIX.test(suffix);
    return derive(`${tierDigit.toLowerCase()}-${model}${suffix.toUpperCase()}`, 'Intel', family, {
      gen,
      socket: mobile ? undefined : gen ? INTEL_GEN_SOCKET[gen] : undefined,
      unlocked: /k/i.test(suffix),
      igpu: !/f/i.test(suffix),
      mobile,
    });
  }

  if ((m = text.match(RE_RYZEN))) {
    const [, tierDigit = '5', model = '', suffix = ''] = m;
    const genDigit = Number(model[0]);
    const mobile = /^(h|hs|hx|u|e)$/i.test(suffix);
    return derive(`Ryzen ${tierDigit} ${model}${suffix.toUpperCase()}`, 'AMD', `Ryzen ${tierDigit}`, {
      gen: genDigit,
      socket: mobile ? undefined : RYZEN_GEN_SOCKET[genDigit],
      unlocked: /x/i.test(suffix) || !suffix,
      igpu: /g/i.test(suffix) || genDigit >= 7,
      mobile,
    });
  }

  if ((m = text.match(RE_THREADRIPPER))) {
    const [, model = '', suffix = ''] = m;
    const genDigit = Number(model[0]);
    return derive(`Threadripper ${model}${suffix.toUpperCase()}`, 'AMD', 'Threadripper', {
      gen: genDigit,
      socket: genDigit >= 7 ? 'sTR5' : genDigit >= 3 ? 'sTRX4' : 'TR4',
      segment: 'hedt', unlocked: true,
    });
  }

  if ((m = text.match(RE_EPYC))) {
    const [, model = ''] = m;
    return derive(`EPYC ${model}`, 'AMD', 'EPYC', { socket: 'SP3', segment: 'server' });
  }

  if ((m = text.match(RE_APPLE))) {
    const [, chip = 'm1', variant] = m;
    const name = `Apple ${chip.toUpperCase()}${variant ? ' ' + variant[0]!.toUpperCase() + variant.slice(1).toLowerCase() : ''}`;
    return derive(name, 'Apple', `Apple ${chip.toUpperCase()}`, { igpu: true });
  }

  if ((m = text.match(RE_XEON))) {
    const [, line, model] = m;
    if (line || model) {
      const family = line ? `Xeon ${line[0]!.toUpperCase()}${line.slice(1).toLowerCase()}`.replace(/^Xeon E(\d)$/, 'Xeon E$1') : 'Xeon';
      return derive(`Xeon ${[line?.toUpperCase(), model].filter(Boolean).join('-')}`.trim(), 'Intel', family, { segment: 'server' });
    }
  }

  if ((m = text.match(RE_LEGACY_AMD))) {
    const name = m[0].trim();
    const family = /fx/i.test(name) ? 'FX' : /phenom/i.test(name) ? 'Phenom' : 'Athlon';
    return derive(name.toUpperCase(), 'AMD', family, { socket: family === 'FX' ? 'AM3+' : undefined });
  }

  if ((m = text.match(RE_PENTIUM_CELERON))) {
    const [, line = 'Pentium', model = ''] = m;
    const family = line[0]!.toUpperCase() + line.slice(1).toLowerCase();
    return derive(`${family}${model ? ' ' + model.toUpperCase() : ''}`, 'Intel', family, { igpu: true });
  }

  return null;
}

function derive(name: string, brand: CpuBrand, family: string, extra: Partial<CpuModel>): CpuMatch {
  const def = FAMILY_DEFAULT_CORES[family];
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name, brand, family, exact: false,
    segment: extra.segment ?? (extra.mobile ? 'mobile' : 'consumer'),
    cores: def?.[0],
    threads: def ? (def[1] ? def[0] * 2 : def[0]) : undefined,
    ...extra,
  };
}
