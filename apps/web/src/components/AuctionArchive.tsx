import { useEffect, useMemo, useState } from 'react';
import {
  defaultBidFilters, lotUrl, matchingLots, sourceUrl, type AuctionArchiveData, type BidFilters,
} from '../lib/auction-history.js';
import './auction-archive.css';

const pageSize = 20;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function ArchiveTable({ archive }: { archive: AuctionArchiveData }) {
  const [filters, setFilters] = useState(defaultBidFilters);
  const [page, setPage] = useState(0);
  const lots = useMemo(() => matchingLots(archive.lots, filters), [archive, filters]);
  const groups = useMemo(() => [...new Set(archive.lots.map(lot => lot.group))].sort(), [archive]);
  const states = useMemo(() => [...new Set(archive.lots.map(lot => lot.state))].sort(), [archive]);
  const offset = page * pageSize;
  function update(values: Partial<BidFilters>) {
    setPage(0);
    setFilters(current => ({ ...current, ...values }));
  }

  return (
    <>
      <p>Ended U.S. federal auctions · {archive.lots.at(-1)?.ended} to {archive.lots[0]?.ended} UTC.
        Each amount is the last reported bid for the whole lot. A lot can include many items.
        Sale outcome, unit count and delivered cost are unverified.</p>
      <div className="auction-tools">
        <label>Find a lot<input type="search" value={filters.query} placeholder="Dell, OptiPlex, lot ID…"
          onChange={e => update({ query: e.target.value })} /></label>
        <label>Hardware<select value={filters.group} onChange={e => update({ group: e.target.value })}>
          <option value="">All groups</option>
          {groups.map(group => <option key={group}>{group}</option>)}
        </select></label>
        <label>State or territory<select value={filters.state} onChange={e => update({ state: e.target.value })}>
          <option value="">All regions</option>
          {states.map(state => <option key={state}>{state}</option>)}
        </select></label>
        <label>Max lot bid (USD)<input type="number" min="0" step="0.01" value={filters.maximum}
          onChange={e => update({ maximum: e.target.value })} placeholder="Any" /></label>
        <label>Order<select value={filters.order} onChange={e => update({ order: e.target.value as BidFilters['order'] })}>
          <option value="recent">Latest close</option>
          <option value="ascending">Lowest bid</option>
          <option value="descending">Highest bid</option>
        </select></label>
        <button type="button" onClick={() => update(defaultBidFilters)}>Reset</button>
      </div>
      <div className="auction-pages">
        <strong role="status">{lots.length
          ? (offset + 1) + '–' + Math.min(offset + pageSize, lots.length) + ' of ' + lots.length + ' lots'
          : 'No matching lots. Try a wider search.'}</strong>
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <button type="button" disabled={offset + pageSize >= lots.length} onClick={() => setPage(page + 1)}>Next</button>
      </div>
      {lots.length > 0 && <div className="inv-scroll" role="region" aria-label="Past auction bids" tabIndex={0}>
        <table>
          <thead><tr><th>Archived lot</th><th>Group</th><th>Region</th><th>Closed (UTC)</th><th>Bids</th><th>Lot bid (USD)</th></tr></thead>
          <tbody>{lots.slice(offset, offset + pageSize).map(lot =>
            <tr key={lot.id}>
              <td><a href={lotUrl(lot.page)} target="_blank" rel="noopener noreferrer">{lot.title} ↗</a>
                <small>{lot.id}</small></td>
              <td>{lot.group}</td><td>{lot.state}</td><td>{lot.ended}</td>
              <td>{lot.bids}</td><td>{dollars.format(lot.usd)}</td>
            </tr>)}</tbody>
        </table>
      </div>}
      <p>From <a href="https://govauctions.app" target="_blank" rel="noopener noreferrer">GovAuctions</a>,{' '}
        <a href={sourceUrl(archive.revision)} target="_blank" rel="noopener noreferrer">U.S. Government (GSA) Surplus Auction Dataset</a>
        {' '}({archive.generated}), licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank"
          rel="noopener noreferrer">CC BY 4.0</a>. PC Scout selected and categorized {archive.lots.length.toLocaleString()}
        {' '}of {archive.sourceRows.toLocaleString()} records by title and bid evidence. Some original lot links may have expired.
        This archive is separate from saved offers and valuations.</p>
    </>
  );
}

export function AuctionArchive() {
  const [open, setOpen] = useState(false);
  const [archive, setArchive] = useState<AuctionArchiveData>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open || archive) return;
    let active = true;
    setError(false);
    // Lazy load the bundled snapshot. Opening history never contacts an auction site.
    void import('../data/gsa-archive.json').then(data => {
      if (active) setArchive(data.default);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [open, archive]);
  return (
    <details id="surplus-history" className="quality auction-archive" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>U.S. government auction history · Past bids</summary>
      {open && (archive ? <ArchiveTable archive={archive} /> : error
        ? <p role="alert">Could not load the local auction archive. Reload the app and try again.</p>
        : <p role="status">Reading past bids…</p>)}
    </details>
  );
}
