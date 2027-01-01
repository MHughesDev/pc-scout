import type { CatalogPage } from './catalog.js';
import type { MarketPage } from './market.js';
import { gaps, num, rate } from './data-health.js';

type HardwareKeys = { coverage: { keys: number; matched: number; unknown: number; ambiguous: number } };
type ReferenceIds = { products: number; withGtin: number; withMpn: number; ambiguousProducts: number; revisedProducts: number };
type DriveIndex = { coverage: { cells: number; dates: string[]; medians: number; conflicts: number; lowComparisons: number } };
type ExtraBlender = { available: false } | { available: true; release: { eligible: number; published: string };
  comparison: { shared: number; changed: number } };
type DriveGroups = { coverage: { raw: number; groups: number; evidence: number; conflictRows: number } };
type DisplayGroups = { coverage: { raw: number; codes: number; groups: number; evidence: number; disputed: number;
  diagonal: number; resolution: number } };

type Components = { total: number; coverage: { cells: number; rows: number; fields: unknown[]; populated: number }[] };
type Regional = { coverage: { observations: number; regionalObservations: number; titles: number; dates: string[] } };
type StorageHistory = { identifiers?: { matched: number; identified: number; distinct: number };
  coverage: { observations: number; sellers: string[]; through: string; dates: string[] }; unavailable: boolean };
type PriceHistories = {
  date: string; dates: string[]; observations: number; groups: number; raw: number;
  discovery: number; conflicts: number; missingMethod: number; duplicates: number;
  overlap: { possible: number; dates: string[]; incomplete: boolean };
};
type Certifications = { total: number; publications: { records: number; cells: number; columns: number }[] };
function keys(label: string, page?: HardwareKeys) {
  const c = page?.coverage;
  return [label + ' · reference keys', c && num(c.keys), c &&
    num(c.matched) + ' resolved · ' + num(c.unknown) + ' unknown · ' + num(c.ambiguous) + ' ambiguous'];
}

/** Read local publications only. Render each unit with its own denominator.
 * One missing or disabled integration must not zero out the rest of the report. */
export async function referenceRows(read: (url: string) => Promise<unknown>) {
  const missing: string[] = [];
  const get = async <T>(url: string) => {
    try { return await read(url) as T; }
    catch { missing.push(url.split('?')[0]!); return undefined; }
  };
  const [market, catalog, regional, spec, storage, lots, sample, parts, auctions, pci, usb, hdd, identity, extra, video, drives, displays, histories] = await Promise.all([
    get<MarketPage>('/api/market?offset=100000'), get<CatalogPage>('/api/market/catalog?offset=100000'),
    get<Regional>('/api/market/regional?offset=100000'), get<Certifications>('/api/specifications?offset=70000'),
    get<StorageHistory>('/api/market/storage?offset=100000'),
    import('../data/gsa-archive.json').then(m => m.default), import('../data/blender-sample.json').then(m => m.default),
    get<Components>('/api/component-specifications?offset=100000'),
    import('../data/bidprowl-statistics.json').then(m => m.default),
    get<HardwareKeys>('/api/specifications/pci?offset=100000'),
    get<HardwareKeys>('/api/specifications/usb?offset=100000'),
    get<DriveIndex>('/api/market/hdd-index?offset=10000'),
    get<ReferenceIds>('/api/collection/reference-coverage'),
    get<ExtraBlender>('/api/benchmarks/blender?offset=600000'),
    import('../data/video-gpu.json').then(m => m.default),
    get<DriveGroups>('/api/storage-models'),
    get<DisplayGroups>('/api/display-models'),
    get<PriceHistories>('/api/market/histories?offset=200000'),
  ]);
  const m = market?.coverage, r = regional?.coverage;
  const overlap = histories?.overlap;
  const priceDays = storage?.coverage, ids = storage?.identifiers;
  const disk = hdd?.coverage, smart = drives?.coverage, panel = displays?.coverage;
  const completed = video.rows.filter(r => r.status === 'ok').length;
  const holes = [...gaps(m?.ignored || m?.retention.omitted ? [] : m?.weeks.map(w => w.through) ?? [], 7).map(d => 'Pricify ' + d),
    ...gaps(disk?.dates ?? [], 1).map(d => 'HDDHunt ' + d),
    ...gaps(catalog?.omitted || catalog?.ignored ? [] : catalog?.dates ?? [], 1).map(d => 'TechFuelHQ ' + d),
    ...gaps(histories?.dates ?? [], 1).map(d => 'TechFuelHQ model groups ' + d),
    ...gaps(priceDays?.dates ?? [], 1).map(d => '1TB.us ' + d)];
  const opening = (lots as { openings?: unknown[] }).openings;
  const cells = spec?.publications.reduce((n, p) => n + p.cells, 0);
  const possible = spec?.publications.reduce((n, p) => n + p.columns * p.records, 0);
  const technical = parts?.coverage.reduce((n, p) => n + p.cells, 0);
  const technicalSlots = parts?.coverage.reduce((n, p) => n + p.rows * p.fields.length, 0);
  const expected = m?.weeks.reduce((n, w) => n + w.products * 7, 0);
  return { missing: missing.sort(), holes, entries: [
    ['Pricify · US daily lows', m && num(m.observations), m && num(m.products) + ' IDs · ' + num(m.stores.length) +
      ' store labels · ' + num(expected! - m.observations) + ' missing daily lows · through ' + m.through],
    ['Pricify · prior closes', m && num(m.closes.priorOnly), m &&
      'Prior only · ' + num(m.closes.corrected) + ' revised · ' + num(m.closes.withheld) + ' withheld on identity change'],
    ['Pricify · IDs with valid GTIN', identity && num(identity.withGtin), identity &&
      num(identity.products) + ' IDs · ' + num(identity.withMpn) + ' maker/MPN · ' + num(identity.ambiguousProducts) +
      ' ambiguous · ' + num(identity.revisedProducts) + ' revised'],
    ['TechFuelHQ · daily asks', catalog && num(catalog.observations), catalog &&
      num(catalog.total) + ' on ' + catalog.date + ' · ' + num(catalog.excluded) + ' excluded that day'],
    ['TechFuelHQ · model group prices', histories && num(histories.observations), histories &&
      num(histories.groups) + ' groups · ' + num(histories.dates.length) + ' UTC days through ' + histories.date +
      ' · items can vary within a group'],
    ['TechFuelHQ · excluded group records', histories && num(histories.raw - histories.observations), histories &&
      num(histories.raw) + ' raw · ' + num(histories.discovery) + ' discovery only · ' + num(histories.conflicts) +
      ' conflicts · ' + num(histories.missingMethod) + ' missing method · ' + num(histories.duplicates) + ' repeats'],
    ['TechFuelHQ · possible catalog overlaps', overlap?.dates.length ? num(overlap.possible) : undefined, overlap &&
      (overlap.dates.length ? num(overlap.dates.length) + ' shared UTC ' + (overlap.dates.length === 1 ? 'day' : 'days') +
        ' · same category and price, similar titles · identity unconfirmed' : 'No shared dates to compare') +
      (overlap.incomplete ? ' · partial catalog' : '')],
    ['CostInflation · dated prices', r && num(r.observations), r && num(r.titles) + ' titles · ' +
      num(r.regionalObservations) + ' ZIP observations · through ' + r.dates.at(-1)],
    ['1TB.us · asking prices', priceDays && num(priceDays.observations), priceDays &&
      num(priceDays.sellers.length) + ' seller labels · listed shipping included · through ' + priceDays.through],
    ['1TB.us · scoped item IDs', ids && num(ids.distinct), ids && num(ids.identified) + ' of ' +
      num(ids.matched) + ' rows identified on ' + priceDays?.through + ' · shared IDs count once'],
    ['HDDHunt · price index cells', disk && num(disk.cells), disk && num(disk.dates.length) + ' dates · ' +
      num(disk.medians) + ' medians · ' + num(disk.conflicts) + ' conflicts · ' + num(disk.lowComparisons) + ' comparable lows'],
    ['ENERGY STAR · certifications', spec && num(spec.total), spec && num(spec.publications.length) + ' EPA tables · ' +
      rate(cells!, possible!) + ' of cells populated, including metadata'],
    ['Component references', parts && num(parts.total), parts &&
      num(parts.coverage.reduce((n, p) => n + p.populated, 0)) + ' with technical data · ' +
      num(technical!) + ' populated fields · ' + rate(technical!, technicalSlots!) + ' of group fields'],
    keys('PCI', pci), keys('USB', usb),
    ['Storage · reported model groups', smart && num(smart.groups), smart && num(smart.evidence) + ' source reports · ' +
      num(smart.raw) + ' raw rows · ' + num(smart.conflictRows) + ' conflicting rows withheld'],
    ['Displays · reported groups', panel && num(panel.groups), panel && num(panel.evidence) + ' reports · ' +
      num(panel.codes) + ' codes · ' + num(panel.disputed) + ' with varying specifications'],
    ['Displays · resolution reported', panel && num(panel.resolution), panel &&
      rate(panel.resolution, panel.evidence) + ' of accepted reports · diagonal reported in ' + rate(panel.diagonal, panel.evidence)],
    ['BidProwl · aggregate cells', num(auctions.electronics.cells.length + auctions.families.cells.length),
      'Published summaries only · captured ' + auctions.captured],
    ['GovAuctions · bids', num(lots.lots.length), 'Whole lots · edition ' + lots.generated],
    ...(opening ? [['GovAuctions · opening only', num(opening.length), 'Zero reported bids']] : []),
    ['Blender · submissions', num(sample.rows.length), 'Selected sample · edition ' + sample.date],
    ['Blender · operator release', extra?.available ? num(extra.release.eligible) : undefined,
      extra?.available ? extra.release.published + ' · ' + num(extra.comparison.shared) + ' overlap sample · ' +
      num(extra.comparison.changed) + ' changed' : extra ? 'No local release selected' : 'Unreadable release'],
    ['GPU workload · completed trials', num(completed), num(video.rows.length - completed) + ' failed trials kept separate'],
  ], omitted: (m?.retention.omitted ?? 0) + (catalog?.omitted ?? 0),
    ignored: (m?.ignored ?? 0) + (catalog?.ignored ?? 0), incomplete: !!missing.length || !!overlap?.incomplete || !!catalog?.omitted || !!catalog?.ignored || !!m?.ignored || !!m?.retention.omitted, unavailable: catalog?.unavailable || storage?.unavailable };
}
