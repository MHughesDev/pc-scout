import { defineProvider } from './define.js';

/** City directory only. Site existence does not establish syndication rights. */
const CRAIGSLIST_CITIES: Array<[string, string]> = [
  ['joplin', 'Joplin, MO'], ['springfield', 'Springfield, MO'], ['fayar', 'Fayetteville, AR'],
  ['fortsmith', 'Fort Smith, AR'], ['tulsa', 'Tulsa, OK'], ['kansascity', 'Kansas City, MO'],
  ['sfbay', 'San Francisco Bay Area'], ['losangeles', 'Los Angeles'], ['newyork', 'New York'],
  ['chicago', 'Chicago'], ['seattle', 'Seattle'], ['austin', 'Austin'], ['boston', 'Boston'],
  ['denver', 'Denver'], ['miami', 'Miami'], ['atlanta', 'Atlanta'], ['dallas', 'Dallas'],
  ['portland', 'Portland'], ['phoenix', 'Phoenix'], ['sandiego', 'San Diego'], ['houston', 'Houston'],
  ['philadelphia', 'Philadelphia'], ['minneapolis', 'Minneapolis'], ['detroit', 'Detroit'],
  ['toronto', 'Toronto'], ['vancouver', 'Vancouver'],
];

function craigslistCity(subdomain: string, cityName: string) {
  const canadian = subdomain === 'toronto' || subdomain === 'vancouver';
  return defineProvider({
    definition: {
      id: `craigslist-${subdomain}`, name: `Craigslist (${cityName})`, tier: 'T5', cost: 'restricted',
      category: 'classifieds', regions: [canadian ? 'CA' : 'US'], kinds: ['pc', 'part'],
      nativeFacets: [], rateLimit: { rps: 1, burst: 1 }, enabled: false,
      disabledReason: 'Restricted. Craigslist requires a separate license for this use. No approved feed.',
      notes: 'City directory only. No automated search or RSS polling. See docs/CLASSIFIEDS.md.',
    },
  });
}

const REGIONAL_CLASSIFIEDS = [
  { id: 'leboncoin', name: 'Leboncoin (France)', region: 'FR' },
  { id: 'kleinanzeigen', name: 'Kleinanzeigen (Germany)', region: 'DE' },
  { id: 'marktplaats', name: 'Marktplaats (Netherlands)', region: 'NL' },
  { id: 'wallapop', name: 'Wallapop (Spain)', region: 'ES' },
  { id: 'subito', name: 'Subito (Italy)', region: 'IT' },
  { id: 'blocket', name: 'Blocket (Sweden)', region: 'SE' },
  { id: 'tori', name: 'Tori (Finland)', region: 'FI' },
  { id: 'dba', name: 'DBA (Denmark)', region: 'DK' },
  { id: 'finn', name: 'FINN (Norway)', region: 'NO' },
  { id: 'olx-pl', name: 'OLX (Poland)', region: 'PL' },
  { id: 'olx-br', name: 'OLX (Brazil)', region: 'BR' },
  { id: 'olx-in', name: 'OLX (India)', region: 'IN' },
  { id: 'olx-pt', name: 'OLX (Portugal)', region: 'PT' },
  { id: 'olx-ro', name: 'OLX (Romania)', region: 'RO' },
  { id: 'anibis', name: 'Anibis (Switzerland)', region: 'CH' },
  { id: 'willhaben', name: 'Willhaben (Austria)', region: 'AT' },
  { id: 'kijiji', name: 'Kijiji (Canada)', region: 'CA' },
  { id: 'gumtree-uk', name: 'Gumtree (UK)', region: 'GB' },
  { id: 'gumtree-au', name: 'Gumtree (Australia)', region: 'AU' },
  { id: 'jiji-ng', name: 'Jiji (Nigeria)', region: 'NG' },
];

export const classifiedsProviders = [
  ...CRAIGSLIST_CITIES.map(([sub, city]) => craigslistCity(sub, city)),
  ...REGIONAL_CLASSIFIEDS.map((p) =>
    defineProvider({
      definition: {
        id: p.id, name: p.name, tier: 'T2', cost: 'free_open', category: 'classifieds',
        regions: [p.region], kinds: ['pc', 'part'], nativeFacets: [],
        rateLimit: { rps: 1, burst: 3 }, notes: 'Demo only. No verified access, feed, language or native filters.',
      },
      fixtureCount: 22,
    }),
  ),
];
