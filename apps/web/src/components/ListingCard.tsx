import type { Listing } from '@pc-scout/core';
import { CONDITION_LABELS } from '@pc-scout/core';
import { formatUSD, timeAgo } from '../lib/format.js';

function specLine(l: Listing): string {
  if (l.kind === 'pc' && l.specs.kind === 'pc') {
    const parts = [l.specs.cpu?.model, l.specs.gpu?.model ?? (l.specs.gpu?.integrated ? 'Integrated GPU' : undefined), l.specs.memory?.totalGB ? `${l.specs.memory.totalGB}GB RAM` : undefined, l.specs.storageTotalGB ? `${l.specs.storageTotalGB >= 1000 ? (l.specs.storageTotalGB / 1000).toFixed(1) + 'TB' : l.specs.storageTotalGB + 'GB'} storage` : undefined];
    return parts.filter(Boolean).join(' · ');
  }
  if (l.specs.kind === 'part') {
    const parts = [l.specs.gpu?.model, l.specs.cpu?.model, l.specs.memory?.totalGB ? `${l.specs.memory.totalGB}GB` : undefined, l.specs.storage?.capacityGB ? `${l.specs.storage.capacityGB}GB` : undefined];
    return parts.filter(Boolean).join(' · ');
  }
  return '';
}

function ConditionBadge({ l }: { l: Listing }) {
  const cls = l.condition === 'for_parts' ? 'badge-broken' : l.condition.startsWith('used') ? 'badge-used' : l.condition.startsWith('refurb') ? 'badge-refurb' : 'badge-new';
  return <span className={`badge ${cls}`}>{CONDITION_LABELS[l.condition]}</span>;
}

export function ListingCard({ listing, view, sourceCount }: { listing: Listing; view: 'grid' | 'list'; sourceCount?: number }) {
  const priceUsd = listing.priceConverted?.amount ?? listing.price.amount;
  const img = listing.images[0]?.url;

  if (view === 'list') {
    return (
      <a className="listing-row" href={listing.url} target="_blank" rel="noreferrer noopener">
        <div className="thumb-sm">{img ? <img src={img} alt="" loading="lazy" /> : <div className="thumb-placeholder" />}</div>
        <div className="row-main">
          <div className="row-title">{listing.cleanTitle}</div>
          <div className="row-spec">{specLine(listing)}</div>
        </div>
        <ConditionBadge l={listing} />
        <div className="row-source">{listing.provider.name}{sourceCount && sourceCount > 1 ? ` +${sourceCount - 1}` : ''}</div>
        <div className="row-age">{timeAgo(listing.postedAt)}</div>
        <div className="row-price">
          {formatUSD(priceUsd)}
          {listing.score.valueDeltaPct !== undefined && listing.score.valueDeltaPct > 8 && (
            <span className="value-tag">−{listing.score.valueDeltaPct}%</span>
          )}
        </div>
      </a>
    );
  }

  return (
    <a className="listing-card" href={listing.url} target="_blank" rel="noreferrer noopener">
      <div className="card-thumb">
        {img ? <img src={img} alt="" loading="lazy" /> : <div className="thumb-placeholder" />}
        <ConditionBadge l={listing} />
        {listing.discountPct ? <span className="badge badge-discount">-{listing.discountPct}%</span> : null}
      </div>
      <div className="card-body">
        <div className="card-title" title={listing.cleanTitle}>{listing.cleanTitle}</div>
        <div className="card-spec">{specLine(listing)}</div>
        <div className="card-footer">
          <span className="card-price">
            {formatUSD(priceUsd)}
            {listing.score.valueDeltaPct !== undefined && listing.score.valueDeltaPct > 8 && (
              <span className="value-tag">−{listing.score.valueDeltaPct}%</span>
            )}
          </span>
          <span className="card-source">{listing.provider.name}{sourceCount && sourceCount > 1 ? ` +${sourceCount - 1} more` : ''}</span>
        </div>
      </div>
    </a>
  );
}
