import { AuctionTimeline } from './AuctionTimeline.js';
import { useEffect, useMemo, useState } from 'react';
import {
  defaultBidFilters, lotAmount, lotUrl, matchingLots, sourceUrl, type AuctionArchiveData, type BidFilters,
} from '../lib/auction-history.js';
import './auction-archive.css';

const pageSize = 20;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function ArchiveTable({ archive }: { archive: AuctionArchiveData }) {
  const [filters, setFilters] = useState(defaultBidFilters);
  const [page, setPage] = useState(0);
  const opening = filters.evidence === 'opening';
  const pool = opening ? archive.openings : archive.lots;
  const lots = useMemo(() => matchingLots(pool, filters), [pool, filters]);
  const groups = useMemo(() => [...new Set(pool.map(lot => lot.group))].sort(), [pool]);
  const states = useMemo(() => [...new Set(pool.map(lot => lot.state))].sort(), [pool]);
  const offset = page * pageSize;
  function update(values: Partial<BidFilters>) {
    setPage(0);
    setFilters(current => ({ ...current, ...values }));
  }

  return (
    <>
      <p>GovAuctions · {pool.length > 0 && <>Closed {pool.at(-1)?.ended} to {pool[0]?.ended} UTC. </>}
        {opening ? 'These lots had zero reported bids. The opening amount is the seller’s starting price.'
          : 'Each amount is the last reported bid on the whole lot.'}
        {' '}Sale outcome, unit count, buyer premium and delivered cost are unverified.</p>
      <div className="auction-tools">
        <label>GSA price evidence<select value={filters.evidence} onChange={e => update({
          ...defaultBidFilters, evidence: e.target.value === 'opening' ? 'opening' : 'bid',
        })}>
          <option value="bid">Reported bids ({archive.lots.length})</option>
          <option value="opening">Opening only ({archive.openings.length})</option>
        </select></label>
        <label>Find a lot<input type="search" value={filters.query} placeholder="Title, city or lot ID…"
          onChange={e => update({ query: e.target.value })} /></label>
        <label>Hardware<select value={filters.group} onChange={e => update({ group: e.target.value })}>
          <option value="">All groups</option>
          {groups.map(group => <option key={group}>{group}</option>)}
        </select></label>
        <label>State or territory<select value={filters.state} onChange={e => update({ state: e.target.value })}>
          <option value="">All regions</option>
          {states.map(state => <option key={state}>{state}</option>)}
        </select></label>
        <label>Max lot amount (USD)<input type="number" min="0" step="0.01" value={filters.maximum}
          onChange={e => update({ maximum: e.target.value })} placeholder="Any" /></label>
        <label>Order<select value={filters.order} onChange={e => update({ order: e.target.value as BidFilters['order'] })}>
          <option value="recent">Latest close</option>
          <option value="ascending">Lowest amount</option>
          <option value="descending">Highest amount</option>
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
      {lots.length > 0 && <div className="inv-scroll" role="region" aria-label={opening ? 'Opening amounts' : 'Past auction bids'} tabIndex={0}>
        <table>
          <thead><tr><th>Archived lot</th><th>Group</th><th>Region</th><th>Closed (UTC)</th><th>Bids</th><th>{opening ? 'Opening' : 'Lot bid'} (USD)</th></tr></thead>
          <tbody>{lots.slice(offset, offset + pageSize).map(lot =>
            <tr key={lot.id}>
              <td><a href={lotUrl(lot.page)} target="_blank" rel="noopener noreferrer">{lot.title} ↗</a>
                <small>{lot.id} · {lot.condition ?? 'Condition unknown'}</small></td>
              <td>{lot.group}</td><td>{[lot.city, lot.state].filter(Boolean).join(', ')}</td><td>{lot.ended}</td>
              <td>{lot.bids}</td><td>{dollars.format(lotAmount(lot))}<AuctionTimeline archive={archive} lot={lot} /></td>
            </tr>)}</tbody>
        </table>
      </div>}
      <p>From <a href="https://govauctions.app" target="_blank" rel="noopener noreferrer">GovAuctions</a>,{' '}
        <a href={sourceUrl(archive.revision)} target="_blank" rel="noopener noreferrer">U.S. Government (GSA) Surplus Auction Dataset</a>
        {' '}({archive.generated}), licensed under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank"
          rel="noopener noreferrer">CC BY 4.0</a>. PC Scout selected and categorized {(archive.lots.length + archive.openings.length).toLocaleString()}
        {' '}of {archive.sourceRows.toLocaleString()} records by title and price evidence. Some original lot links may have expired.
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
      <summary>U.S. government auction history · Past bids and opening prices</summary>
      {open && (archive ? <ArchiveTable archive={archive} /> : error
        ? <p role="alert">Could not load the local auction archive. Reload the app and try again.</p>
        : <p role="status">Reading past bids…</p>)}
    </details>
  );
}
