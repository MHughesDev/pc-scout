import type { Listing, ResultRow } from '@pc-scout/core';
import { CONDITION_LABELS } from '@pc-scout/core';
import { auctionText, priceText, safeOutboundUrl, shippingText, timeAgo } from '../lib/format.js';

function specLine(listing: Listing): string {
  const s = listing.specs;
  const ram = s.memory;
  const memory = [
    ram?.modules && ram.moduleGB ? `${ram.modules}×${ram.moduleGB} GB` : ram?.totalGB && `${ram.totalGB} GB RAM`,
    ram?.type, ram?.formFactor, ram?.speedMTs && `${ram.speedMTs} MT/s`, ram?.cas && `CL${ram.cas}`,
  ].filter(Boolean).join(' ');
  const storage = s.kind === 'pc' ? s.storageTotalGB : s.storage?.capacityGB;
  return [s.cpu?.model, s.gpu?.model ?? (s.gpu?.integrated ? 'Integrated GPU' : undefined),
    memory, storage && `${storage} GB storage`].filter(Boolean).join(' · ');
}

function ConditionBadge({ l }: { l: Listing }) {
  if (l.conditionKnown === false) return <span className="badge badge-unknown">Condition unknown</span>;
  const cls = l.condition === 'for_parts' ? 'badge-broken' : l.condition.startsWith('used') ? 'badge-used' : l.condition.startsWith('refurb') ? 'badge-refurb' : 'badge-new';
  return <span className={`badge ${cls}`}>{CONDITION_LABELS[l.condition]}</span>;
}

function SellerLink({ listing, live, children }: { listing: Listing; live: boolean; children: React.ReactNode }) {
  const href = live ? safeOutboundUrl(listing.url) : undefined;
  return href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <span>{children}</span>;
}

export function ListingCard({ row, view, live }: { row: ResultRow; view: 'grid' | 'list'; live: boolean }) {
  const listing = 'primary' in row ? row.primary : row;
  const others = 'primary' in row ? row.sources.filter((s) => s.id !== listing.id) : [];
  const img = live ? safeOutboundUrl(listing.images[0]?.url) : undefined;
  const grid = view === 'grid';
  const delta = listing.score.valueDeltaPct;
  return (
    <article className={grid ? 'listing-card' : 'listing-row'}>
      <div className={grid ? 'card-thumb' : 'thumb-sm'}>
        {img ? <img src={img} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="thumb-placeholder">{live ? 'No image' : 'Demo'}</div>}
        {grid && <ConditionBadge l={listing} />}
        {grid && Boolean(listing.discountPct) && <span className="badge badge-discount">−{listing.discountPct}%</span>}
      </div>
      <div className={grid ? 'card-body' : 'row-main'}>
        <div className={grid ? 'card-title' : 'row-title'} title={listing.title}>
          <SellerLink listing={listing} live={live}>{listing.cleanTitle || listing.title}</SellerLink>
        </div>
        <div className="offer-spec">{specLine(listing)}</div>
        <div className="offer-meta">{!grid && <ConditionBadge l={listing} />} {listing.provider.name} · {listing.seller.name ?? 'Seller unknown'} {timeAgo(listing.postedAt)}</div>
        <div className="offer-meta">{auctionText(listing)}</div>
        <div className="offer-cost">
          <strong>{priceText(listing)}</strong>
          {delta !== undefined && delta > 8 && <span className="value-tag">{delta}% below median</span>}
          <span>{shippingText(listing)}</span>
        </div>
        {others.length > 0 && (
          <details className="other-offers">
            <summary>Compare {others.length} other {others.length === 1 ? 'offer' : 'offers'}</summary>
            {others.map((offer) => (
              <div key={offer.id}>
                <SellerLink listing={offer} live={live}>{offer.provider.name} · {priceText(offer)}</SellerLink>
                <div>{shippingText(offer)} · {auctionText(offer)}</div>
              </div>
            ))}
          </details>
        )}
      </div>
    </article>
  );
}
