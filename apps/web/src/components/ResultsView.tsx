import { useMemo, useState } from 'react';
import type { Listing, ListingGroup, SortMode } from '@pc-scout/core';
import { ListingCard } from './ListingCard.js';

const SORTS: Array<[SortMode, string]> = [
  ['relevance', 'Relevance'], ['best_value', 'Best value'], ['price_asc', 'Price: low to high'],
  ['price_desc', 'Price: high to low'], ['newest', 'Newest'], ['discount', 'Biggest discount'],
];

export function ResultsView({ listings, groups }: { listings: Listing[]; groups: ListingGroup[] }) {
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<SortMode>('relevance');
  const [grouped, setGrouped] = useState(true);

  const groupedIds = useMemo(() => new Set(groups.flatMap((g) => g.sources.map((s) => s.id))), [groups]);
  const singles = useMemo(() => listings.filter((l) => !groupedIds.has(l.id)), [listings, groupedIds]);

  const rows = useMemo(() => {
    const items: Array<{ listing: Listing; sourceCount?: number }> = grouped
      ? [...groups.map((g) => ({ listing: g.primary, sourceCount: g.sources.length })), ...singles.map((l) => ({ listing: l }))]
      : listings.map((l) => ({ listing: l }));
    const dir = sort === 'price_desc' ? -1 : 1;
    return [...items].sort((a, b) => {
      switch (sort) {
        case 'price_asc': case 'price_desc':
          return dir * ((a.listing.priceConverted?.amount ?? a.listing.price.amount) - (b.listing.priceConverted?.amount ?? b.listing.price.amount));
        case 'best_value':
          return (b.listing.score.valueDeltaPct ?? 0) - (a.listing.score.valueDeltaPct ?? 0);
        case 'newest':
          return (b.listing.postedAt ?? '').localeCompare(a.listing.postedAt ?? '');
        case 'discount':
          return (b.listing.discountPct ?? 0) - (a.listing.discountPct ?? 0);
        default:
          return b.listing.score.composite - a.listing.score.composite;
      }
    });
  }, [grouped, groups, singles, listings, sort]);

  if (!listings.length) {
    return <div className="empty-state">No results yet. Run a search to see listings stream in.</div>;
  }

  return (
    <div className="results-view">
      <div className="results-toolbar">
        <div className="view-toggle">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')}>Grid</button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>List</button>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group duplicates
        </label>
        <select value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="result-count">{rows.length.toLocaleString()} results</span>
      </div>
      <div className={view === 'grid' ? 'listing-grid' : 'listing-list'}>
        {rows.map(({ listing, sourceCount }) => (
          <ListingCard key={listing.id} listing={listing} view={view} sourceCount={sourceCount} />
        ))}
      </div>
    </div>
  );
}
