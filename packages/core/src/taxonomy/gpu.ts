/**
 * GPU lexicon.
 *
 * `tier` is a coarse raster-performance index normalized so the current
 * flagship sits at 100. It exists so a user can ask for "at least a 3060"
 * without naming 40 equivalent cards, and so value scoring can compare
 * unlike listings. It is deliberately approximate — v2 (Benchmarks) replaces
 * it with measured data keyed on the same `id`.
 */
export interface GpuModel {
  id: string;          // canonical, lowercase-kebab
  name: string;        // display
  brand: 'NVIDIA' | 'AMD' | 'Intel' | 'Matrox' | 'Other';
  series: string;      // grouping for facets, e.g. "RTX 40"
  vramGB: number;
  tier: number;        // 0..100
  year: number;
  segment: 'consumer' | 'workstation' | 'datacenter' | 'mobile';
  /** Extra spellings seen in listings, beyond the auto-generated ones. */
  aliases?: string[];
}

const g = (
  id: string, name: string, brand: GpuModel['brand'], series: string,
  vramGB: number, tier: number, year: number,
  segment: GpuModel['segment'] = 'consumer', aliases?: string[],
): GpuModel => ({ id, name, brand, series, vramGB, tier, year, segment, aliases });

export const GPU_MODELS: GpuModel[] = [
  // ── NVIDIA GeForce RTX 50 ────────────────────────────────────────────────
  g('rtx-5090', 'RTX 5090', 'NVIDIA', 'RTX 50', 32, 100, 2025),
  g('rtx-5080', 'RTX 5080', 'NVIDIA', 'RTX 50', 16, 78, 2025),
  g('rtx-5070-ti', 'RTX 5070 Ti', 'NVIDIA', 'RTX 50', 16, 68, 2025),
  g('rtx-5070', 'RTX 5070', 'NVIDIA', 'RTX 50', 12, 57, 2025),
  g('rtx-5060-ti', 'RTX 5060 Ti', 'NVIDIA', 'RTX 50', 16, 45, 2025),
  g('rtx-5060', 'RTX 5060', 'NVIDIA', 'RTX 50', 8, 38, 2025),
  g('rtx-5050', 'RTX 5050', 'NVIDIA', 'RTX 50', 8, 29, 2025),
  // ── NVIDIA GeForce RTX 40 ────────────────────────────────────────────────
  g('rtx-4090', 'RTX 4090', 'NVIDIA', 'RTX 40', 24, 88, 2022),
  g('rtx-4080-super', 'RTX 4080 SUPER', 'NVIDIA', 'RTX 40', 16, 72, 2024),
  g('rtx-4080', 'RTX 4080', 'NVIDIA', 'RTX 40', 16, 70, 2022),
  g('rtx-4070-ti-super', 'RTX 4070 Ti SUPER', 'NVIDIA', 'RTX 40', 16, 63, 2024),
  g('rtx-4070-ti', 'RTX 4070 Ti', 'NVIDIA', 'RTX 40', 12, 58, 2023),
  g('rtx-4070-super', 'RTX 4070 SUPER', 'NVIDIA', 'RTX 40', 12, 55, 2024),
  g('rtx-4070', 'RTX 4070', 'NVIDIA', 'RTX 40', 12, 48, 2023),
  g('rtx-4060-ti-16gb', 'RTX 4060 Ti 16GB', 'NVIDIA', 'RTX 40', 16, 38, 2023),
  g('rtx-4060-ti', 'RTX 4060 Ti', 'NVIDIA', 'RTX 40', 8, 37, 2023),
  g('rtx-4060', 'RTX 4060', 'NVIDIA', 'RTX 40', 8, 31, 2023),
  // ── NVIDIA GeForce RTX 30 ────────────────────────────────────────────────
  g('rtx-3090-ti', 'RTX 3090 Ti', 'NVIDIA', 'RTX 30', 24, 62, 2022),
  g('rtx-3090', 'RTX 3090', 'NVIDIA', 'RTX 30', 24, 58, 2020),
  g('rtx-3080-ti', 'RTX 3080 Ti', 'NVIDIA', 'RTX 30', 12, 57, 2021),
  g('rtx-3080-12gb', 'RTX 3080 12GB', 'NVIDIA', 'RTX 30', 12, 54, 2022),
  g('rtx-3080', 'RTX 3080', 'NVIDIA', 'RTX 30', 10, 52, 2020),
  g('rtx-3070-ti', 'RTX 3070 Ti', 'NVIDIA', 'RTX 30', 8, 44, 2021),
  g('rtx-3070', 'RTX 3070', 'NVIDIA', 'RTX 30', 8, 41, 2020),
  g('rtx-3060-ti', 'RTX 3060 Ti', 'NVIDIA', 'RTX 30', 8, 36, 2020),
  g('rtx-3060', 'RTX 3060', 'NVIDIA', 'RTX 30', 12, 28, 2021),
  g('rtx-3060-8gb', 'RTX 3060 8GB', 'NVIDIA', 'RTX 30', 8, 26, 2022),
  g('rtx-3050', 'RTX 3050', 'NVIDIA', 'RTX 30', 8, 20, 2022),
  // ── NVIDIA GeForce RTX 20 / GTX 16 ───────────────────────────────────────
  g('rtx-2080-ti', 'RTX 2080 Ti', 'NVIDIA', 'RTX 20', 11, 42, 2018),
  g('rtx-2080-super', 'RTX 2080 SUPER', 'NVIDIA', 'RTX 20', 8, 36, 2019),
  g('rtx-2080', 'RTX 2080', 'NVIDIA', 'RTX 20', 8, 34, 2018),
  g('rtx-2070-super', 'RTX 2070 SUPER', 'NVIDIA', 'RTX 20', 8, 32, 2019),
  g('rtx-2070', 'RTX 2070', 'NVIDIA', 'RTX 20', 8, 28, 2018),
  g('rtx-2060-super', 'RTX 2060 SUPER', 'NVIDIA', 'RTX 20', 8, 26, 2019),
  g('rtx-2060', 'RTX 2060', 'NVIDIA', 'RTX 20', 6, 22, 2019),
  g('gtx-1660-ti', 'GTX 1660 Ti', 'NVIDIA', 'GTX 16', 6, 19, 2019),
  g('gtx-1660-super', 'GTX 1660 SUPER', 'NVIDIA', 'GTX 16', 6, 18, 2019),
  g('gtx-1660', 'GTX 1660', 'NVIDIA', 'GTX 16', 6, 16, 2019),
  g('gtx-1650-super', 'GTX 1650 SUPER', 'NVIDIA', 'GTX 16', 4, 14, 2019),
  g('gtx-1650', 'GTX 1650', 'NVIDIA', 'GTX 16', 4, 11, 2019),
  // ── NVIDIA GeForce GTX 10 and older ──────────────────────────────────────
  g('gtx-1080-ti', 'GTX 1080 Ti', 'NVIDIA', 'GTX 10', 11, 30, 2017),
  g('gtx-1080', 'GTX 1080', 'NVIDIA', 'GTX 10', 8, 24, 2016),
  g('gtx-1070-ti', 'GTX 1070 Ti', 'NVIDIA', 'GTX 10', 8, 23, 2017),
  g('gtx-1070', 'GTX 1070', 'NVIDIA', 'GTX 10', 8, 21, 2016),
  g('gtx-1060-6gb', 'GTX 1060 6GB', 'NVIDIA', 'GTX 10', 6, 15, 2016),
  g('gtx-1060-3gb', 'GTX 1060 3GB', 'NVIDIA', 'GTX 10', 3, 13, 2016),
  g('gtx-1050-ti', 'GTX 1050 Ti', 'NVIDIA', 'GTX 10', 4, 9, 2016),
  g('gtx-1050', 'GTX 1050', 'NVIDIA', 'GTX 10', 2, 7, 2016),
  g('gtx-980-ti', 'GTX 980 Ti', 'NVIDIA', 'GTX 900', 6, 19, 2015),
  g('gtx-980', 'GTX 980', 'NVIDIA', 'GTX 900', 4, 15, 2014),
  g('gtx-970', 'GTX 970', 'NVIDIA', 'GTX 900', 4, 13, 2014),
  g('gtx-960', 'GTX 960', 'NVIDIA', 'GTX 900', 2, 8, 2015),
  g('gtx-950', 'GTX 950', 'NVIDIA', 'GTX 900', 2, 6, 2015),
  g('gtx-780-ti', 'GTX 780 Ti', 'NVIDIA', 'GTX 700', 3, 13, 2013),
  g('gtx-780', 'GTX 780', 'NVIDIA', 'GTX 700', 3, 11, 2013),
  g('gtx-770', 'GTX 770', 'NVIDIA', 'GTX 700', 2, 9, 2013),
  g('gtx-760', 'GTX 760', 'NVIDIA', 'GTX 700', 2, 7, 2013),
  g('gtx-750-ti', 'GTX 750 Ti', 'NVIDIA', 'GTX 700', 2, 5, 2014),
  g('gtx-680', 'GTX 680', 'NVIDIA', 'GTX 600', 2, 8, 2012),
  g('gtx-670', 'GTX 670', 'NVIDIA', 'GTX 600', 2, 7, 2012),
  g('gtx-660', 'GTX 660', 'NVIDIA', 'GTX 600', 2, 5, 2012),
  g('gt-1030', 'GT 1030', 'NVIDIA', 'GT', 2, 3, 2017),
  g('gt-730', 'GT 730', 'NVIDIA', 'GT', 2, 1, 2014),
  g('gt-710', 'GT 710', 'NVIDIA', 'GT', 1, 1, 2014),
  // ── NVIDIA workstation / datacenter ──────────────────────────────────────
  g('rtx-6000-ada', 'RTX 6000 Ada', 'NVIDIA', 'RTX Ada', 48, 80, 2022, 'workstation'),
  g('rtx-a6000', 'RTX A6000', 'NVIDIA', 'RTX A', 48, 56, 2020, 'workstation'),
  g('rtx-a5000', 'RTX A5000', 'NVIDIA', 'RTX A', 24, 45, 2021, 'workstation'),
  g('rtx-a4000', 'RTX A4000', 'NVIDIA', 'RTX A', 16, 33, 2021, 'workstation'),
  g('rtx-a2000', 'RTX A2000', 'NVIDIA', 'RTX A', 12, 20, 2021, 'workstation'),
  g('quadro-rtx-8000', 'Quadro RTX 8000', 'NVIDIA', 'Quadro', 48, 42, 2018, 'workstation'),
  g('quadro-rtx-5000', 'Quadro RTX 5000', 'NVIDIA', 'Quadro', 16, 31, 2018, 'workstation'),
  g('quadro-p2000', 'Quadro P2000', 'NVIDIA', 'Quadro', 5, 10, 2017, 'workstation'),
  g('quadro-k2200', 'Quadro K2200', 'NVIDIA', 'Quadro', 4, 5, 2014, 'workstation'),
  g('tesla-p40', 'Tesla P40', 'NVIDIA', 'Tesla', 24, 20, 2016, 'datacenter'),
  g('tesla-p100', 'Tesla P100', 'NVIDIA', 'Tesla', 16, 22, 2016, 'datacenter'),
  g('tesla-m40', 'Tesla M40', 'NVIDIA', 'Tesla', 24, 14, 2015, 'datacenter'),
  g('a100', 'A100', 'NVIDIA', 'Datacenter', 40, 70, 2020, 'datacenter'),
  g('h100', 'H100', 'NVIDIA', 'Datacenter', 80, 95, 2022, 'datacenter'),
  // ── AMD Radeon RX 9000 / 7000 ────────────────────────────────────────────
  g('rx-9070-xt', 'RX 9070 XT', 'AMD', 'RX 9000', 16, 66, 2025),
  g('rx-9070', 'RX 9070', 'AMD', 'RX 9000', 16, 58, 2025),
  g('rx-9060-xt', 'RX 9060 XT', 'AMD', 'RX 9000', 16, 42, 2025),
  g('rx-7900-xtx', 'RX 7900 XTX', 'AMD', 'RX 7000', 24, 71, 2022),
  g('rx-7900-xt', 'RX 7900 XT', 'AMD', 'RX 7000', 20, 63, 2022),
  g('rx-7900-gre', 'RX 7900 GRE', 'AMD', 'RX 7000', 16, 55, 2023),
  g('rx-7800-xt', 'RX 7800 XT', 'AMD', 'RX 7000', 16, 50, 2023),
  g('rx-7700-xt', 'RX 7700 XT', 'AMD', 'RX 7000', 12, 44, 2023),
  g('rx-7600-xt', 'RX 7600 XT', 'AMD', 'RX 7000', 16, 33, 2024),
  g('rx-7600', 'RX 7600', 'AMD', 'RX 7000', 8, 31, 2023),
  // ── AMD Radeon RX 6000 / 5000 ────────────────────────────────────────────
  g('rx-6950-xt', 'RX 6950 XT', 'AMD', 'RX 6000', 16, 56, 2022),
  g('rx-6900-xt', 'RX 6900 XT', 'AMD', 'RX 6000', 16, 53, 2020),
  g('rx-6800-xt', 'RX 6800 XT', 'AMD', 'RX 6000', 16, 51, 2020),
  g('rx-6800', 'RX 6800', 'AMD', 'RX 6000', 16, 45, 2020),
  g('rx-6750-xt', 'RX 6750 XT', 'AMD', 'RX 6000', 12, 40, 2022),
  g('rx-6700-xt', 'RX 6700 XT', 'AMD', 'RX 6000', 12, 38, 2021),
  g('rx-6650-xt', 'RX 6650 XT', 'AMD', 'RX 6000', 8, 31, 2022),
  g('rx-6600-xt', 'RX 6600 XT', 'AMD', 'RX 6000', 8, 30, 2021),
  g('rx-6600', 'RX 6600', 'AMD', 'RX 6000', 8, 26, 2021),
  g('rx-6500-xt', 'RX 6500 XT', 'AMD', 'RX 6000', 4, 14, 2022),
  g('rx-6400', 'RX 6400', 'AMD', 'RX 6000', 4, 10, 2022),
  g('rx-5700-xt', 'RX 5700 XT', 'AMD', 'RX 5000', 8, 29, 2019),
  g('rx-5700', 'RX 5700', 'AMD', 'RX 5000', 8, 26, 2019),
  g('rx-5600-xt', 'RX 5600 XT', 'AMD', 'RX 5000', 6, 23, 2020),
  g('rx-5500-xt', 'RX 5500 XT', 'AMD', 'RX 5000', 8, 15, 2019),
  // ── AMD Vega / Polaris / older ───────────────────────────────────────────
  g('radeon-vii', 'Radeon VII', 'AMD', 'Vega', 16, 28, 2019),
  g('rx-vega-64', 'RX Vega 64', 'AMD', 'Vega', 8, 24, 2017),
  g('rx-vega-56', 'RX Vega 56', 'AMD', 'Vega', 8, 21, 2017),
  g('rx-590', 'RX 590', 'AMD', 'RX 500', 8, 17, 2018),
  g('rx-580', 'RX 580', 'AMD', 'RX 500', 8, 15, 2017),
  g('rx-570', 'RX 570', 'AMD', 'RX 500', 4, 13, 2017),
  g('rx-560', 'RX 560', 'AMD', 'RX 500', 4, 7, 2017),
  g('rx-550', 'RX 550', 'AMD', 'RX 500', 2, 4, 2017),
  g('rx-480', 'RX 480', 'AMD', 'RX 400', 8, 14, 2016),
  g('rx-470', 'RX 470', 'AMD', 'RX 400', 4, 12, 2016),
  g('rx-460', 'RX 460', 'AMD', 'RX 400', 2, 6, 2016),
  g('r9-390', 'R9 390', 'AMD', 'R9 300', 8, 13, 2015),
  g('r9-380', 'R9 380', 'AMD', 'R9 300', 4, 9, 2015),
  g('r9-290', 'R9 290', 'AMD', 'R9 200', 4, 11, 2013),
  g('r9-280x', 'R9 280X', 'AMD', 'R9 200', 3, 9, 2013),
  g('hd-7970', 'HD 7970', 'AMD', 'HD 7000', 3, 8, 2011),
  g('hd-7850', 'HD 7850', 'AMD', 'HD 7000', 2, 5, 2012),
  g('w5700', 'Radeon Pro W5700', 'AMD', 'Radeon Pro', 8, 26, 2019, 'workstation'),
  g('wx-7100', 'Radeon Pro WX 7100', 'AMD', 'Radeon Pro', 8, 14, 2016, 'workstation'),
  g('mi25', 'Radeon Instinct MI25', 'AMD', 'Instinct', 16, 22, 2017, 'datacenter'),
  // ── Intel Arc ────────────────────────────────────────────────────────────
  g('arc-b580', 'Arc B580', 'Intel', 'Arc B', 12, 34, 2024),
  g('arc-b570', 'Arc B570', 'Intel', 'Arc B', 10, 29, 2025),
  g('arc-a770-16gb', 'Arc A770 16GB', 'Intel', 'Arc A', 16, 31, 2022),
  g('arc-a770', 'Arc A770', 'Intel', 'Arc A', 8, 30, 2022),
  g('arc-a750', 'Arc A750', 'Intel', 'Arc A', 8, 28, 2022),
  g('arc-a580', 'Arc A580', 'Intel', 'Arc A', 8, 23, 2023),
  g('arc-a380', 'Arc A380', 'Intel', 'Arc A', 6, 11, 2022),
];

export const GPU_BY_ID = new Map(GPU_MODELS.map((m) => [m.id, m]));

export const GPU_SERIES = [...new Set(GPU_MODELS.map((m) => m.series))];

export const GPU_BRANDS = ['NVIDIA', 'AMD', 'Intel'] as const;

/** Board partners — not the chip, but worth filtering on for parts search. */
export const GPU_AIB_BRANDS = [
  'ASUS', 'MSI', 'Gigabyte', 'EVGA', 'Zotac', 'Palit', 'Gainward', 'PNY',
  'Sapphire', 'XFX', 'PowerColor', 'ASRock', 'Inno3D', 'Colorful', 'Galax',
  'Founders Edition', 'Sparkle', 'Acer Predator', 'Intel Limited Edition',
];

/**
 * Ordered matchers. Longest/most-specific names must be tested first so that
 * "RTX 4070 Ti SUPER" is not swallowed by "RTX 4070".
 */
const ESCAPE = /[.*+?^${}()|[\]\\]/g;
const esc = (s: string) => s.replace(ESCAPE, '\\$&');

function spellings(m: GpuModel): string[] {
  const out = new Set<string>([m.name]);
  const n = m.name;
  // "RTX 4070" ↔ "RTX4070" ↔ "Geforce RTX 4070"
  out.add(n.replace(/\s+/g, ''));
  if (m.brand === 'NVIDIA' && /^(RTX|GTX|GT)\b/.test(n)) {
    out.add(`GeForce ${n}`);
    out.add(`Nvidia ${n}`);
  }
  if (m.brand === 'AMD' && /^RX\b/.test(n)) {
    out.add(`Radeon ${n}`);
    out.add(n.replace(/^RX\s*/, 'Radeon RX '));
  }
  if (m.brand === 'Intel' && /^Arc\b/.test(n)) out.add(`Intel ${n}`);
  // Capacity-qualified ids ("RTX 4060 Ti 16GB") also match the bare name;
  // the capacity disambiguation happens in the parser via VRAM proximity.
  for (const a of m.aliases ?? []) out.add(a);
  return [...out];
}

export const GPU_MATCHERS: Array<{ model: GpuModel; re: RegExp; specificity: number }> = GPU_MODELS
  .map((model) => {
    const alts = spellings(model)
      .map(esc)
      .map((s) => s.replace(/\\ /g, '[\\s-]*'))
      .sort((a, b) => b.length - a.length);
    return {
      model,
      re: new RegExp(`(?<![a-z0-9])(?:${alts.join('|')})(?![a-z0-9])`, 'i'),
      specificity: Math.max(...spellings(model).map((s) => s.length)),
    };
  })
  .sort((a, b) => b.specificity - a.specificity);

/** Integrated graphics markers — a PC with one of these has no discrete GPU. */
export const IGPU_PATTERNS =
  /\b(integrated\s*(graphics|gpu)|igpu|uhd\s*graphics(\s*\d{3})?|hd\s*graphics(\s*\d{3,4})?|iris\s*(xe|plus|pro)?|intel\s*arc\s*graphics|vega\s*[3-9]\b|vega\s*1[01]\b|radeon\s*graphics\b|onboard\s*(video|graphics)|apple\s*m[1-4]\s*(gpu)?)\b/i;

export function findGpu(text: string): GpuModel | null {
  for (const { model, re } of GPU_MATCHERS) if (re.test(text)) return model;
  return null;
}

/** All GPU mentions in a string, in match order, deduped. */
export function findAllGpus(text: string): GpuModel[] {
  const seen = new Set<string>();
  const out: GpuModel[] = [];
  for (const { model, re } of GPU_MATCHERS) {
    if (seen.has(model.id)) continue;
    if (re.test(text)) { seen.add(model.id); out.push(model); }
  }
  return out;
}
