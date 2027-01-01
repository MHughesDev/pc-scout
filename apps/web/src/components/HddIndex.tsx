import React, { useState } from 'react';
import { dateLabel, price } from '../lib/market.js';
import { useReport } from './useMarketReport.js';

type Point = {
  date: string; tb: number; price: number; low: number; curve: number | null; median: number | null;
  n: number | null; listings: number; title: string; brand: string; updated: string; flags: string[];
  lowChange: number | null; medianChange: number | null; lowHold: string | null; medianHold: string | null;
};
type Report = {
  coverage: {
    dates: string[]; missing: string[]; tiers: number[]; cells: number; medians: number; preGuard: number;
    earlierUpdates: number; repeated: number; conflicts: number; ambiguous: number;
    lowComparisons: number; medianComparisons: number; committed: string; commit: string; source: string;
  };
  items: Point[]; total: number; offset: number;
};

function change(delta: number | null, hold: string | null) {
  if (delta === null) return <small>Withheld · {hold}</small>;
  if (!delta) return <small>No change</small>;
  return <small className={delta < 0 ? 'market-down' : 'market-up'}>{delta > 0 ? '+' : ''}{price(delta)}</small>;
}

export function HddTable({ items, release, history }: { items: Point[]; release: string; history: boolean }) {
  return <div className="hdd-table" role="region" aria-label="US HDD price index" tabIndex={0}>
    <table>
      <thead><tr><th>{history ? 'Snapshot' : 'Capacity'}</th><th>Low / TB</th><th>Median / TB</th>
        <th>Median sample</th><th>Reported low and evidence</th></tr></thead>
      <tbody>{items.map(r => <tr key={r.date + r.tb}>
        <th scope="row">{history ? <time dateTime={r.date}>{dateLabel(r.date)}</time> : r.tb + ' TB'}</th>
        <td><strong>{price(r.low)}</strong>{change(r.lowChange, r.lowHold)}</td>
        <td><strong>{r.median === null ? 'Unreported' : price(r.median)}</strong>{change(r.medianChange, r.medianHold)}</td>
        <td>{r.n === null ? 'Unreported' : r.n}<small>{r.listings} listings in tier</small></td>
        <td><details>
          <summary>{r.brand} · {price(r.price)} list
            {!!r.flags.length && <small className="market-up">{r.flags.join(' · ')}</small>}
          </summary>
          <p>{r.title}</p>
          <p>Listing update · <time dateTime={r.updated}>{r.updated}</time></p>
          {r.curve !== null && <p>Daily low {price(r.low)}/TB. The separate published curve reports {price(r.curve)}/TB.
            Neither value establishes an exact product match.</p>}
          <p><a href={release + '/price-index-' + r.date + '.json'} target="_blank" rel="noreferrer">Daily detail</a>
            {' · '}<a href={release + '/price-index-' + r.date + '.csv'} target="_blank" rel="noreferrer">CSV</a>
            {' · '}<a href={release + '/price-index-timeseries.jsonl'} target="_blank" rel="noreferrer">Published curve</a></p>
        </details></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function HddIndex() {
  const [date, setDate] = useState('');
  const [tier, setTier] = useState('');
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams({ offset: String(offset) });
  if (tier) params.set('tier', tier);
  else if (date) params.set('date', date);
  const { data, prior, status } = useReport<Report>('/api/market/hdd-index?' + params);
  const meta = (data ?? prior)?.coverage;
  const release = meta && meta.source + '/blob/' + meta.commit;
  return <section className="hdd-index" aria-labelledby="hdd-heading">
    <header className="market-heading">
      <div><small>AMAZON US · HISTORICAL LIST PRICES · USD</small><h1 id="hdd-heading">Hard drive price index</h1>
        <p>New internal 3.5-inch SATA drives by nominal capacity. A tier can change its lowest-priced model.</p>
      </div>
      {meta && <div className="market-totals">
        <span><b>{meta.dates.length}</b>Snapshot days</span>
        <span><b>{meta.cells.toLocaleString()}</b>Tier lows</span>
        <span><b>{meta.medians.toLocaleString()}</b>Tier medians</span>
      </div>}
    </header>
    <p>Adapted from <a href="https://hddhunt.com/" target="_blank" rel="noreferrer">HDDHunt</a> ·{' '}
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.
      Prices are reported in US dollars. Stock, delivered cost and completed sales are unknown.</p>
    {meta && <>
      <div className="market-controls">
        <label>Compare<select value={tier} onChange={e => { setTier(e.target.value); setOffset(0); }}>
          <option value="">All capacities on one date</option>
          {meta.tiers.map(t => <option key={t} value={t}>{t} TB daily history</option>)}
        </select></label>
        {!tier && <label>Snapshot date<select value={date || meta.dates[0]} onChange={e => setDate(e.target.value)}>
          {meta.dates.map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}
        </select></label>}
      </div>
      <details className="hdd-coverage">
        <summary>{dateLabel(meta.dates.at(-1)!)} – {dateLabel(meta.dates[0]!)} · {meta.missing.length} missing days · Method and gaps</summary>
        <p>Missing UTC dates · {meta.missing.join(', ')}. No changes cross a gap. Each daily change compares the same tier to the preceding calendar day.</p>
        <p>Median samples can be smaller than the total tier depth. Median reporting began August 20, 2026.
          The publisher introduced a capacity filter on August 27. We withhold low comparisons involving flagged rows.</p>
        <p>{meta.preGuard} before screening · {meta.earlierUpdates} earlier listing updates · {meta.repeated} repeated values and timestamps
          {' · '}{meta.conflicts} disagreements with the curve · {meta.ambiguous} mixed-capacity titles. Flags can overlap.</p>
        <p>Across {meta.cells} daily tiers, {meta.lowComparisons} low changes and {meta.medianComparisons} median changes are comparable.
          The index shares marketplace coverage with other price sources. It contributes no individual offers.</p>
        <p><a href={release + '/README.md'} target="_blank" rel="noreferrer">Pinned methodology</a> · Committed {meta.committed}.
          Converted to cents with separate quality flags and daily changes.</p>
      </details>
    </>}
    {status}
    {data && release && <>
      <p>Daily changes appear below each price. Expand the low for the original title and update time.</p>
      <HddTable items={data.items} release={release} history={!!tier} />
      {data.total > 25 && <div className="market-pager">
        <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Previous</button>
        <span role="status">{offset + 1}–{offset + data.items.length} of {data.total}</span>
        <button disabled={offset + data.items.length >= data.total} onClick={() => setOffset(offset + 25)}>Next</button>
      </div>}
    </>}
  </section>;
}
