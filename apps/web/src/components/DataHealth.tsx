import { useEffect, useState } from 'react';
import { hardwareFields, PART_CATEGORY_LABELS, type DataHealth, type PartCategory } from '@pc-scout/core';
import { readInventory } from '../lib/inventory.js';
import { duration, fieldRows, gaps, num, rate, sourceAdvice } from '../lib/data-health.js';
import type { CatalogPage } from '../lib/catalog.js';
import type { MarketPage } from '../lib/market.js';
import type { SourceReport } from '../lib/sources.js';
import './data-health.css';

const label = (category: string) => category === 'pc' ? 'Whole computers'
  : PART_CATEGORY_LABELS[category as PartCategory] ?? category;

function Pairs({ title, rows }: { title: string; rows: [string, number][] }) {
  return <section><h3>{title}</h3>{!rows.length && <p>No observations</p>}
    <dl>{rows.map(([k, v]) => <div key={k}><dt>{k.replaceAll('_', ' ')}</dt><dd>{num(v)}</dd></div>)}</dl>
  </section>;
}

function Trend({ data }: { data: DataHealth }) {
  const [key, setKey] = useState<'observations' | 'products' | 'imported' | 'saved'>('observations');
  const peak = Math.max(...data.days.map(d => d[key]), 1);
  return <section className="dh-trend">
    <div className="dh-row"><h3>Retained history · 14 UTC days</h3>
      <select aria-label="Daily measure" value={key} onChange={e => setKey(e.target.value as typeof key)}>
        <option value="observations">Search observations</option><option value="products">Product origins</option>
        <option value="imported">File observations</option><option value="saved">Search rows by write day</option>
      </select>
    </div>
    <div className="dh-scroll"><div className="dh-bars">{data.days.map(d =>
      <div key={d.date} title={d.date}><b>{num(d[key])}</b>
        <i style={{ height: (d[key] / peak * 75) + 'px' }} /><time dateTime={d.date}>{d.date.slice(5)}</time>
      </div>)}</div></div>
    <small>{key === 'saved' ? 'Write day for retained rows since instrumentation.' : 'Observation date, including today so far.'} Product origins use the source observation on the retained product.
      A zero means there is no retained evidence for that day.</small>
  </section>;
}

function Matrix({ data, sources }: { data: DataHealth; sources?: SourceReport }) {
  const [filter, setFilter] = useState('');
  const [all, setAll] = useState(false);
  const [selection, select] = useState('');
  const rows = new Map(data.providers.map(p => [p.provider, p]));
  const names = new Map(sources?.rows.map(r => [r.id, r.name]));
  const ids = [...new Set([...rows.keys(), ...(all ? names.keys() : [])])].filter(id =>
    (id + ' ' + (names.get(id) ?? '')).toLowerCase().includes(filter.toLowerCase()));
  const categories = [...new Set([...data.fields.map(f => f.category), 'pc', 'unknown',
    ...data.providers.flatMap(p => Object.keys(p.categories))])];
  const visible = categories.filter(k => all || data.providers.some(p => p.categories[k]));
  const id = ids.includes(selection) ? selection : ids[0];
  const p = id ? rows.get(id) : undefined;
  return <>
    <section className="dh-matrix">
      <div className="dh-row"><h3>Latest listings by provider and category</h3>
        <input type="search" placeholder="Filter providers" aria-label="Filter providers" value={filter}
          onChange={e => setFilter(e.target.value)} />
        <label><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Include empty rows and columns</label>
      </div>
      <p>Select a provider for details. Counts include authorized imports. Zero says nothing about external inventory.</p>
      {!ids.length ? <p>No matching providers. Include empty rows to see registrations.</p> :
        <div className="dh-scroll"><table><thead><tr><th>Provider</th><th>Listings</th><th>Verified</th>
          {visible.map(k => <th key={k}>{label(k)}</th>)}</tr></thead>
          <tbody>{ids.map(key => {
            const row = rows.get(key);
            return <tr key={key} className={key === id ? 'dh-picked' : ''}>
              <th><button aria-pressed={key === id} onClick={() => select(key)}>{names.get(key) ?? key}</button></th>
              <td>{num(row?.listings ?? 0)}</td><td>{num(row?.verified ?? 0)}</td>
              {visible.map(k => <td key={k} className={row?.categories[k] ? 'dh-count' : ''}>{num(row?.categories[k] ?? 0)}</td>)}
            </tr>;
          })}</tbody>
        </table></div>}
    </section>
    {id && <section><h3>{names.get(id) ?? id} · seven-day collection</h3>
      <p>{id.startsWith('import-') ? 'Licensed file history has no live requests.' : sourceAdvice(p)}</p>
      {p && <><dl className="dh-details">
        <div><dt>Provider completions</dt><dd>{p.complete} / {p.attempts} · {rate(p.complete, p.attempts)}</dd></div>
        <div><dt>Failed / partial</dt><dd>{p.failed} / {p.partial}</dd></div>
        <div><dt>HTTP requests</dt><dd>{num(p.requests)}</dd></div>
        <div><dt>HTTP 2xx</dt><dd>{p.successfulRequests ?? '—'} / {p.measuredRequests} · {rate(p.successfulRequests ?? 0, p.measuredRequests)}</dd></div>
        <div><dt>Known sellers*</dt><dd>{p.uniqueSellers ?? '—'} · {p.sellerListings} listings</dd></div>
        <div><dt>Network matches</dt><dd>{num(p.networkMatches)}</dd></div>
        <div><dt>Page duplicates</dt><dd>{num(p.duplicates)} · {p.inconsistent ? '—' : rate(p.duplicates, p.rows)}</dd></div>
        <div><dt>Rejected rows</dt><dd>{num(p.rejected)} · {p.inconsistent ? '—' : rate(p.rejected, p.rows)}</dd></div>
        <div><dt>Input rows</dt><dd>{num(p.rows)}</dd></div>
        <div><dt>Capped / repeats</dt><dd>{num(p.capped)} / {num(p.repeats)}</dd></div>
        <div><dt>Linked listings*</dt><dd>{p.linked} / {p.listings}</dd></div>
      </dl><small>Completions can include partial reads. Rates use instrumented input rows. Repeats include cache holds.
        * Seller and link counts cover the entire current inventory.</small></>}
    </section>}
  </>;
}

function Fields({ data }: { data: DataHealth }) {
  const [category, set] = useState(data.fields.find(g => g.listings)?.category ?? 'memory');
  const group = data.fields.find(g => g.category === category)!;
  const schema = hardwareFields(category as PartCategory);
  return <section>
    <div className="dh-row"><h3>Field completeness by category</h3>
      <select aria-label="Hardware category" value={category} onChange={e => set(e.target.value)}>
        {data.fields.map(g => <option key={g.category} value={g.category}>{label(g.category)} ({num(g.listings)})</option>)}
      </select>
    </div>
    <p>Latest retained listings in this category. Missing and disputed values are excluded from populated counts.
      Conditional fields can be inapplicable.</p>
    <div className="dh-scroll"><table><thead><tr><th>Parsed field</th><th>Populated</th><th>Missing</th><th>Share</th></tr></thead>
      <tbody>{fieldRows(group).map(([key, n]) => <tr key={key}>
        <th>{schema[key]?.label ?? key}<small>{key}</small></th><td>{num(n)}</td><td>{num(group.listings - n)}</td>
        <td>{rate(n, group.listings)}</td></tr>)}</tbody></table></div>
  </section>;
}

type Components = { total: number; coverage: { cells: number; populated: number }[] };
type Regional = { coverage: { observations: number; regionalObservations: number; titles: number; dates: string[] } };
type StorageHistory = { coverage: { observations: number; sellers: string[]; through: string; dates: string[] }; unavailable: boolean };
type Certifications = { total: number; publications: { records: number; cells: number; columns: number }[] };
async function referenceRows(signal: AbortSignal) {
  const get = <T,>(url: string) => readInventory<T>(url, signal).catch(() => undefined);
  const [market, catalog, regional, spec, storage, lots, sample, parts, auctions] = await Promise.all([
    get<MarketPage>('/api/market?offset=100000'), get<CatalogPage>('/api/market/catalog?offset=100000'),
    get<Regional>('/api/market/regional?offset=100000'), get<Certifications>('/api/specifications?offset=70000'),
    get<StorageHistory>('/api/market/storage?offset=100000'),
    import('../data/gsa-archive.json').then(m => m.default), import('../data/blender-sample.json').then(m => m.default),
    get<Components>('/api/component-specifications?offset=100000'),
    import('../data/bidprowl-statistics.json').then(m => m.default),
  ]);
  const m = market?.coverage, r = regional?.coverage;
  const priceDays = storage?.coverage;
  const holes = [...gaps(m?.weeks.map(w => w.through) ?? [], 7).map(d => 'Pricify ' + d),
    ...gaps(catalog?.dates ?? [], 1).map(d => 'TechFuelHQ ' + d),
    ...gaps(priceDays?.dates ?? [], 1).map(d => '1TB.us ' + d)];
  const opening = (lots as { openings?: unknown[] }).openings;
  const cells = spec?.publications.reduce((n, p) => n + p.cells, 0);
  const possible = spec?.publications.reduce((n, p) => n + p.columns * p.records, 0);
  const expected = m?.weeks.reduce((n, w) => n + w.products * 7, 0);
  return { holes, entries: [
    ['Pricify · US daily lows', m && num(m.observations), m && num(m.products) + ' IDs · ' + num(m.stores.length) +
      ' store labels · ' + num(expected! - m.observations) + ' missing daily lows · through ' + m.through],
    ['Pricify · prior closes', m && num(m.closes.priorOnly), m &&
      'Prior only · ' + num(m.closes.corrected) + ' revised · ' + num(m.closes.withheld) + ' withheld on identity change'],
    ['TechFuelHQ · daily asks', catalog && num(catalog.observations), catalog &&
      num(catalog.total) + ' on ' + catalog.date + ' · ' + num(catalog.excluded) + ' excluded that day'],
    ['CostInflation · dated prices', r && num(r.observations), r && num(r.titles) + ' titles · ' +
      num(r.regionalObservations) + ' ZIP observations · through ' + r.dates.at(-1)],
    ['1TB.us · asking prices', priceDays && num(priceDays.observations), priceDays &&
      num(priceDays.sellers.length) + ' seller labels · listed shipping included · through ' + priceDays.through],
    ['ENERGY STAR · certifications', spec && num(spec.total), spec && num(spec.publications.length) + ' EPA tables · ' +
      rate(cells!, possible!) + ' of cells populated, including metadata'],
    ['Component references', parts && num(parts.total), parts &&
      num(parts.coverage.reduce((n, p) => n + p.populated, 0)) + ' with technical data · ' +
      num(parts.coverage.reduce((n, p) => n + p.cells, 0)) + ' populated fields'],
    ['BidProwl · aggregate cells', num(auctions.electronics.cells.length + auctions.families.cells.length),
      'Published summaries only · captured ' + auctions.captured],
    ['GovAuctions · bids', num(lots.lots.length), 'Whole lots · edition ' + lots.generated],
    ...(opening ? [['GovAuctions · opening only', num(opening.length), 'Zero reported bids']] : []),
    ['Blender · submissions', num(sample.rows.length), 'Selected sample · edition ' + sample.date],
  ], omitted: (m?.retention.omitted ?? 0) + (catalog?.omitted ?? 0),
    ignored: (m?.ignored ?? 0) + (catalog?.ignored ?? 0), incomplete: !m || !catalog || !priceDays, unavailable: catalog?.unavailable || storage?.unavailable };
}

export function DataHealthView({ open }: { open: (id: 'sources' | 'inventory' | 'market') => void }) {
  const [page, setPage] = useState('Overview');
  const [version, reload] = useState(0);
  const [data, setData] = useState<DataHealth>();
  const [sources, setSources] = useState<SourceReport>();
  const [reference, setReference] = useState<Awaited<ReturnType<typeof referenceRows>>>();
  const [publicError, setPublicError] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setData(undefined); setSources(undefined); setReference(undefined); setError(false); setPublicError(false);
    void readInventory<DataHealth>('/api/collection/health', signal)
      .then(h => { if (!signal.aborted) setData(h); }).catch(() => { if (!signal.aborted) setError(true); });
    void readInventory<SourceReport>('/api/source-status', signal)
      .then(s => { if (!signal.aborted) setSources(s); }).catch(() => {});
    void referenceRows(signal).then(r => { if (!signal.aborted) setReference(r); }).catch(() => { if (!signal.aborted) setPublicError(true); });
    return () => controller.abort();
  }, [version]);
  const h = data;
  return <main className="dh">
    <div className="dh-row"><h1>Data health</h1>
      <small>{h && 'Measured ' + new Date(h.asOfMs).toLocaleString()}</small>
      <button onClick={() => reload(v => v + 1)}>Refresh measures</button>
    </div>
    {error && <p role="alert">Could not measure local inventory. Check database access and retry.</p>}
    {!error && !h && <p role="status">Reading inventory…</p>}
    {h && <>
      <div className="dh-metrics">{[
        ['Canonical products', h.products], ['Individual listings', h.listings],
        ['Verified active', h.lifecycle.verified_active], ['Retained observations', h.observations],
      ].map(([k, n]) => <div key={k}><span>{k}</span><strong>{num(Number(n))}</strong></div>)}</div>
      <div className="dh-row dh-tabs">{['Overview', 'Provider matrix', 'Specifications', 'Collection'].map(tab =>
        <button key={tab} aria-pressed={tab === page} onClick={() => setPage(tab)}>{tab}</button>)}</div>
      {page === 'Overview' && <>
        <p className="dh-note">{!h.listings ? 'No local listings. Demo searches never write observations.' :
          num(h.imported.listings) + ' listings and ' + num(h.imported.observations) + ' observations came from licensed files.'}
          {' '}<button onClick={() => open('sources')}>Review source access →</button></p>
        <section><div className="dh-row"><h3>Public reference data</h3><button onClick={() => open('market')}>Explore Market →</button></div>
          <p>These collections use different units. They stay outside the inventory totals above.</p>
          {reference ? <><div className="dh-scroll"><table><thead><tr><th>Collection</th><th>Count</th><th>Scope</th></tr></thead>
            <tbody>{reference.entries.map(([name, n, scope]) => <tr key={name}><th>{name}</th><td>{n ?? '—'}</td>
              <td>{scope ?? 'Unavailable'}</td></tr>)}</tbody></table></div>
            <small>Gaps between loaded weekly and daily editions · {reference.holes.join(', ') || (reference.incomplete ? 'Incomplete check' : 'None detected')}.
              {' '}{reference.ignored} ignored files · {reference.omitted} omitted.{reference.unavailable && ' Catalog refresh unavailable.'}</small>
          </> : <p>{publicError ? 'Public archive could not be read. Try refreshing.' : 'Waiting for local publications…'}</p>}
        </section>
        <div className="dh-grid"><Pairs title="Latest availability" rows={Object.entries(h.lifecycle)} />
          <Pairs title="Product pricing" rows={[[ 'Verified fixed price', h.priced ], ['Multiple active providers', h.competing],
            ['No verified fixed price', h.products - h.priced], ['Linked listings', h.linked], ['Unlinked listings', h.listings - h.linked]]} />
          <Pairs title="Selling format" rows={h.formats} /></div>
        <p>Identification rate · {rate(h.linked, h.listings)} of listings linked. Linkage does not measure match accuracy.
          Competing providers can represent the same seller, or different conditions.</p>
        <button onClick={() => open('inventory')}>Inspect listings →</button>
      </>}
      {page === 'Provider matrix' && <>
        <p>{sources ? num(sources.providers) + ' registered · ' + num(sources.configured) + ' configured' : 'Registry counts unavailable'}
          {' · '}{h.providers.filter(p => p.networkMatches > 0).length} providers with complete network matches in seven days.</p>
        <Matrix data={h} sources={sources} />
        <div className="dh-grid"><Pairs title="Manufacturer labels · top 100" rows={h.brands} />
          <Pairs title="Provider regions" rows={h.regions} /><Pairs title="Identity evidence" rows={h.decisions} /></div>
        <p>Known sellers by source · {h.uniqueSellers ?? '—'} across {num(h.sellerListings)} listings, including {h.directStores} direct store sources.
          Sellers on multiple sources can count more than once. Other seller identities remain unknown.</p>
        <p>HTTP 2xx in seven days · {h.successfulRequests ?? '—'} of {num(h.measuredRequests)} instrumented attempts
          {' · '}{rate(h.successfulRequests ?? 0, h.measuredRequests)}. Includes policy and authentication traffic.
          A successful response can still yield no usable data.</p>
      </>}
      {page === 'Specifications' && <><Fields data={h} /><Pairs title="Parser confidence by evidence field"
        rows={[['Below 0.50', h.confidence.low], ['0.50 to below 0.90', h.confidence.medium], ['0.90 and above', h.confidence.high]]} />
        <p>These are parser scores on recorded fields. They do not measure independently verified accuracy.</p></>}
      {page === 'Collection' && <>
        <Trend data={h} />
        <div className="dh-grid"><section><h3>Latest observation age</h3><dl>
          <div><dt>Average</dt><dd>{duration(h.ages.meanMs)}</dd></div>
          <div><dt>Median</dt><dd>{duration(h.ages.medianMs)}</dd></div>
          <div><dt>P95</dt><dd>{duration(h.ages.p95Ms)}</dd></div>
          <div><dt>Within search window</dt><dd>{rate(h.recent, h.listings - h.imported.listings)}</dd></div>
        </dl><small>Age includes imports. Window compliance uses search start and excludes imports, regardless of stock.</small></section>
          <Pairs title="Saved searches by latest status" rows={Object.entries(h.jobs)} />
          <Pairs title="Observation volume" rows={[[ 'Last hour', h.pastHour ], ['Last 24 hours', h.pastDay],
            ['Database bytes', h.databaseBytes], ['Reusable bytes', h.freeBytes]]} /></div>
        <div className="dh-grid">
          <Pairs title="Scheduled source attempts · 7 days" rows={Object.entries(h.scheduled)} />
          <section><h3>Collection backlog</h3><dl>
            <div><dt>Due and unleased</dt><dd>{num(h.due)}</dd></div>
            <div><dt>Longest wait</dt><dd>{duration(h.overdueMs)}</dd></div>
            <div><dt>Rows saved · hour / day</dt><dd>{num(h.savedHour)} / {num(h.savedDay)}</dd></div>
          </dl></section>
          <section><h3>Daily storage · bytes</h3>
            {h.storage.length > 1 ? <p>Net change · {num(h.storage.at(-1)!.bytes - h.storage[0]!.bytes)} bytes</p>
              : <p>Two sampled days needed for growth.</p>}
            <dl>{h.storage.map(r => <div key={r.ms}><dt>{new Date(r.ms).toISOString().slice(0, 10)}</dt><dd>{num(r.bytes)}</dd></div>)}</dl>
            <small>Last recorded run per UTC day. Unsampled dates omitted.</small>
          </section>
        </div>
        <p>Rolling counts exclude file imports. SQLite size includes reusable pages and excludes WAL files and public archives.</p>
      </>}
    </>}
  </main>;
}
