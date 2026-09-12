/** Brand normalization: many spellings in, one canonical name out. */

export interface BrandDef {
  id: string;
  name: string;
  /** Sub-brands and alternate spellings that should fold into this brand. */
  aliases: string[];
  kinds: Array<'pc' | 'part'>;
}

const b = (id: string, name: string, aliases: string[], kinds: BrandDef['kinds'] = ['pc', 'part']): BrandDef =>
  ({ id, name, aliases, kinds });

export const BRANDS: BrandDef[] = [
  // System OEMs
  b('dell', 'Dell', ['dell', 'alienware', 'optiplex', 'precision', 'inspiron', 'xps', 'vostro', 'latitude', 'poweredge']),
  b('hp', 'HP', ['hp', 'hewlett packard', 'hewlett-packard', 'omen', 'victus', 'elitedesk', 'prodesk', 'pavilion', 'envy', 'elitebook', 'probook', 'zbook', 'proliant', 'compaq']),
  b('lenovo', 'Lenovo', ['lenovo', 'thinkpad', 'thinkcentre', 'thinkstation', 'ideapad', 'ideacentre', 'legion', 'loq', 'yoga']),
  b('asus', 'ASUS', ['asus', 'asustek', 'rog', 'republic of gamers', 'tuf', 'proart', 'zenbook', 'vivobook', 'strix']),
  b('acer', 'Acer', ['acer', 'predator', 'nitro', 'aspire', 'swift', 'veriton']),
  b('msi', 'MSI', ['msi', 'micro-star', 'micro star']),
  b('apple', 'Apple', ['apple', 'macbook', 'imac', 'mac mini', 'mac studio', 'mac pro', 'macintosh']),
  b('gigabyte', 'Gigabyte', ['gigabyte', 'aorus', 'gigabyte technology']),
  b('samsung', 'Samsung', ['samsung', 'odyssey']),
  b('microsoft', 'Microsoft', ['microsoft', 'surface']),
  b('framework', 'Framework', ['framework']),
  b('supermicro', 'Supermicro', ['supermicro', 'super micro']),
  b('intel_nuc', 'Intel NUC', ['intel nuc', 'nuc']),
  b('fujitsu', 'Fujitsu', ['fujitsu', 'esprimo', 'celsius', 'futro']),
  b('razer', 'Razer', ['razer', 'blade']),
  b('sony', 'Sony', ['sony', 'vaio']),
  b('toshiba', 'Toshiba', ['toshiba', 'dynabook']),
  b('gateway', 'Gateway', ['gateway']),
  b('system76', 'System76', ['system76']),
  b('raspberry_pi', 'Raspberry Pi', ['raspberry pi', 'raspberrypi']),
  // Boutique builders
  b('ibuypower', 'iBUYPOWER', ['ibuypower', 'ibp']),
  b('cyberpowerpc', 'CyberPowerPC', ['cyberpower', 'cyberpowerpc']),
  b('nzxt', 'NZXT', ['nzxt', 'nzxt bld']),
  b('originpc', 'Origin PC', ['origin pc', 'originpc']),
  b('maingear', 'Maingear', ['maingear']),
  b('falcon_northwest', 'Falcon Northwest', ['falcon northwest', 'falcon nw']),
  b('skytech', 'Skytech', ['skytech']),
  b('digital_storm', 'Digital Storm', ['digital storm']),
  b('starforge', 'Starforge', ['starforge']),
  b('periphio', 'Periphio', ['periphio']),
  b('custom', 'Custom build', ['custom build', 'custom built', 'custom pc', 'self built', 'diy build']),
  // Component brands
  b('corsair', 'Corsair', ['corsair', 'vengeance'], ['part', 'pc']),
  b('gskill', 'G.Skill', ['g.skill', 'gskill', 'g skill', 'trident z', 'ripjaws'], ['part']),
  b('kingston', 'Kingston', ['kingston', 'hyperx', 'fury'], ['part']),
  b('crucial', 'Crucial', ['crucial', 'ballistix'], ['part']),
  b('western_digital', 'Western Digital', ['western digital', 'wd', 'wd_black', 'wd black', 'sandisk'], ['part']),
  b('seagate', 'Seagate', ['seagate', 'ironwolf', 'barracuda', 'exos', 'firecuda'], ['part']),
  b('evga', 'EVGA', ['evga'], ['part']),
  b('zotac', 'Zotac', ['zotac'], ['part']),
  b('sapphire', 'Sapphire', ['sapphire', 'nitro+', 'pulse'], ['part']),
  b('xfx', 'XFX', ['xfx'], ['part']),
  b('powercolor', 'PowerColor', ['powercolor', 'red devil', 'hellhound'], ['part']),
  b('palit', 'Palit', ['palit'], ['part']),
  b('gainward', 'Gainward', ['gainward'], ['part']),
  b('pny', 'PNY', ['pny'], ['part']),
  b('inno3d', 'Inno3D', ['inno3d'], ['part']),
  b('asrock', 'ASRock', ['asrock'], ['part']),
  b('biostar', 'Biostar', ['biostar'], ['part']),
  b('nvidia', 'NVIDIA', ['nvidia', 'founders edition'], ['part']),
  b('amd', 'AMD', ['amd', 'radeon'], ['part']),
  b('intel', 'Intel', ['intel'], ['part']),
  b('noctua', 'Noctua', ['noctua'], ['part']),
  b('be_quiet', 'be quiet!', ['be quiet', 'bequiet'], ['part']),
  b('arctic', 'Arctic', ['arctic', 'arctic cooling'], ['part']),
  b('deepcool', 'DeepCool', ['deepcool'], ['part']),
  b('thermalright', 'Thermaltake', ['thermalright'], ['part']),
  b('thermaltake', 'Thermaltake', ['thermaltake'], ['part']),
  b('cooler_master', 'Cooler Master', ['cooler master', 'coolermaster'], ['part']),
  b('lian_li', 'Lian Li', ['lian li', 'lianli', 'o11'], ['part']),
  b('fractal', 'Fractal Design', ['fractal design', 'fractal'], ['part']),
  b('phanteks', 'Phanteks', ['phanteks'], ['part']),
  b('seasonic', 'Seasonic', ['seasonic', 'sea sonic'], ['part']),
  b('antec', 'Antec', ['antec'], ['part']),
  b('silverstone', 'SilverStone', ['silverstone'], ['part']),
  b('logitech', 'Logitech', ['logitech', 'logitech g'], ['part']),
  b('razer_p', 'Razer', ['razer'], ['part']),
  b('steelseries', 'SteelSeries', ['steelseries'], ['part']),
  b('lg', 'LG', ['lg', 'lg electronics', 'ultragear'], ['part']),
  b('aoc', 'AOC', ['aoc', 'agon'], ['part']),
  b('benq', 'BenQ', ['benq', 'zowie'], ['part']),
  b('dell_mon', 'Dell', ['ultrasharp', 'alienware aw'], ['part']),
  b('viewsonic', 'ViewSonic', ['viewsonic'], ['part']),
  b('micron', 'Micron', ['micron'], ['part']),
  b('sk_hynix', 'SK hynix', ['sk hynix', 'hynix'], ['part']),
  b('teamgroup', 'TEAMGROUP', ['teamgroup', 'team group', 't-force'], ['part']),
  b('adata', 'ADATA', ['adata', 'xpg'], ['part']),
  b('patriot', 'Patriot', ['patriot', 'viper'], ['part']),
  b('lsi', 'LSI / Broadcom', ['lsi', 'broadcom', 'avago'], ['part']),
  b('mellanox', 'Mellanox', ['mellanox', 'connectx'], ['part']),
];

const ALIAS_INDEX = new Map<string, BrandDef>();
for (const brand of BRANDS) {
  for (const a of brand.aliases) ALIAS_INDEX.set(a.toLowerCase(), brand);
  ALIAS_INDEX.set(brand.name.toLowerCase(), brand);
}

/** Longest aliases first so "cooler master" wins over "master". */
const ALIASES_BY_LENGTH = [...ALIAS_INDEX.keys()].sort((a, z) => z.length - a.length);

export function findBrand(text: string, kind?: 'pc' | 'part'): BrandDef | null {
  const hay = ` ${text.toLowerCase().replace(/[^a-z0-9+!. ]+/g, ' ').replace(/\s+/g, ' ')} `;
  for (const alias of ALIASES_BY_LENGTH) {
    if (alias.length < 2) continue;
    if (!hay.includes(` ${alias} `) && !hay.includes(` ${alias}`)) continue;
    const brand = ALIAS_INDEX.get(alias)!;
    if (kind && !brand.kinds.includes(kind)) continue;
    return brand;
  }
  return null;
}

export const PC_BRANDS = BRANDS.filter((x) => x.kinds.includes('pc'));
export const PART_BRANDS = BRANDS.filter((x) => x.kinds.includes('part'));
