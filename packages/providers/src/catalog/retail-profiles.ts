import type { RetailProfile, RetailRoute } from './retail-access.js';

// Pinned destinations for independently authorized feeds. A domain here does
// not assert that it uses a given platform, grants permission or has stock.
type Entry = [id: string, name: string, domain: string];
function profiles(entries: Entry[], routes: RetailRoute[], region = 'US', currency = 'USD',
  group: RetailProfile['group'] = 'retailer', marketplace = false): RetailProfile[] {
  return entries.map(([id, name, domain]) => ({ id, name, domain, group, region, currency, routes, marketplace }));
}

const direct: RetailRoute[] = ['merchant', 'sitemap', 'shopify', 'woo'];
export const retailProfiles: RetailProfile[] = [
  ...profiles([['littlebird-au', 'Little Bird Electronics', 'littlebirdelectronics.com.au']], ['api'], 'AU', 'AUD'),
  ...profiles([['bestbuy', 'Best Buy', 'www.bestbuy.com']], ['api']),
  ...profiles([['woot', 'Woot', 'www.woot.com']], ['api'], 'US', 'USD', 'deals'),
  ...profiles([
    ['amazon-us', 'Amazon US', 'www.amazon.com'], ['newegg', 'Newegg', 'www.newegg.com'],
    ['walmart', 'Walmart', 'www.walmart.com'], ['aliexpress-us', 'AliExpress US', 'www.aliexpress.com'],
    ['alibaba-us', 'Alibaba US', 'www.alibaba.com'], ['temu-us', 'Temu US', 'www.temu.com'],
  ], ['merchant'], 'US', 'USD', 'retailer', true),
  ...profiles([
    ['microcenter', 'Micro Center', 'www.microcenter.com'], ['bhphoto', 'B&H Photo', 'www.bhphotovideo.com'],
    ['adorama', 'Adorama', 'www.adorama.com'], ['antonline', 'Antonline', 'www.antonline.com'],
    ['provantage', 'Provantage', 'www.provantage.com'], ['connection', 'Connection', 'www.connection.com'],
    ['cdw', 'CDW', 'www.cdw.com'], ['insight', 'Insight', 'www.insight.com'],
    ['dell-us', 'Dell US', 'www.dell.com'], ['lenovo-us', 'Lenovo US', 'www.lenovo.com'],
    ['hp-us', 'HP US', 'www.hp.com'], ['asus-us', 'ASUS US', 'shop.asus.com'],
    ['msi-us', 'MSI US', 'us-store.msi.com'], ['samsung-us', 'Samsung US', 'www.samsung.com'],
    ['framework-us', 'Framework US', 'frame.work'], ['patriot-us', 'Patriot Memory', 'www.patriotmemory.com'],
    ['kingston-us', 'Kingston US', 'www.kingston.com'], ['owc-us', 'Other World Computing', 'eshop.macsales.com'],
  ], ['merchant', 'sitemap']),
  ...profiles([
    ['memoryc-us', 'MemoryC US', 'www.memoryc.com'], ['centralcomputer', 'Central Computers', 'www.centralcomputer.com'],
    ['titanrig', 'Titan Rig', 'www.titanrig.com'], ['performance-pcs', 'Performance-PCs', 'www.performance-pcs.com'],
    ['modmymods', 'ModMyMods', 'www.modmymods.com'], ['frozencpu', 'FrozenCPU', 'www.frozencpu.com'],
    ['shop-nzxt-bld', 'NZXT BLD', 'www.nzxt.com'], ['shop-originpc', 'Origin PC', 'www.originpc.com'],
    ['shop-maingear', 'Maingear', 'www.maingear.com'], ['shop-ibuypower', 'iBUYPOWER', 'www.ibuypower.com'],
    ['shop-cyberpowerpc', 'CyberPowerPC', 'www.cyberpowerpc.com'], ['shop-starforge', 'Starforge Systems', 'www.starforgesystems.com'],
    ['shop-periphio', 'Periphio', 'www.periphio.com'], ['shop-corsair', 'Corsair', 'www.corsair.com'],
    ['shop-thermaltake', 'Thermaltake', 'www.thermaltakeusa.com'], ['shop-fractal', 'Fractal Design', 'www.fractal-design.com'],
    ['shop-lianli', 'Lian Li', 'www.lian-li.com'],
  ], direct, 'US', 'USD', 'boutique'),
  ...profiles([
    ['canadacomputers', 'Canada Computers', 'www.canadacomputers.com'],
    ['memoryexpress', 'Memory Express', 'www.memoryexpress.com'],
  ], ['merchant'], 'CA', 'CAD'),
  ...profiles([['newegg-ca', 'Newegg Canada', 'www.newegg.ca']], ['merchant'], 'CA', 'CAD', 'retailer', true),
  ...profiles([
    ['scan-uk', 'Scan (UK)', 'www.scan.co.uk'], ['overclockers-uk', 'Overclockers UK', 'www.overclockers.co.uk'],
    ['ebuyer', 'Ebuyer', 'www.ebuyer.com'], ['ccl-online', 'CCL Online', 'www.cclonline.com'],
    ['novatech', 'Novatech', 'www.novatech.co.uk'],
  ], ['merchant'], 'GB', 'GBP'),
  ...profiles([
    ['mindfactory', 'Mindfactory', 'www.mindfactory.de'], ['alternate', 'Alternate', 'www.alternate.de'],
    ['caseking', 'Caseking', 'www.caseking.de'], ['computeruniverse', 'Computeruniverse', 'www.computeruniverse.net'],
  ], ['merchant'], 'DE', 'EUR'),
  ...profiles([
    ['umart', 'Umart', 'www.umart.com.au'], ['pccasegear', 'PCCaseGear', 'www.pccasegear.com'],
    ['scorptec', 'Scorptec', 'www.scorptec.com.au'], ['msy', 'MSY', 'www.msy.com.au'],
  ], ['merchant'], 'AU', 'AUD'),
];
