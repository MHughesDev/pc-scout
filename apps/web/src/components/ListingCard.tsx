import { QuoteComparison } from './QuoteComparison.js';
import { SystemConfiguration } from './SystemConfiguration.js';
import { HardwareEvidence, type Installation } from './HardwareEvidence.js';
import type { Listing, ListingGroup, OfferRelation, ResultRow } from '@pc-scout/core';
import { groupPrice, relationText } from '../lib/offer-groups.js';
import { CONDITION_LABELS } from '@pc-scout/core';
import { auctionText, offerDetails, priceText, safeOutboundUrl, shippingText, stockLabel, timeAgo } from '../lib/format.js';

const mediaNames = {
  nvme: 'NVMe', hdd: 'HDD', ssd_sata: 'SATA SSD', emmc: 'eMMC', hybrid: 'hybrid', optane: 'Optane', sas: 'SAS',
};

function specLine(listing: Listing): string {
  const s = listing.specs;
  const ram = s.memory;
  const memory = [
    ram?.modules && ram.moduleGB ? `${ram.modules}×${ram.moduleGB} GB` : ram?.totalGB && `${ram.totalGB} GB RAM`,
    ram?.type, ram?.formFactor, ram?.speedMTs && `${ram.speedMTs} MT/s`, ram?.cas && `CL${ram.cas}`,
  ].filter(Boolean).join(' ');
  const storage = s.kind === 'pc' ? s.storageTotalGB : s.storage?.capacityGB;
  const drives = s.kind === 'pc' && s.storage?.length
    ? s.storage.map(drive => drive.capacityGB + ' GB ' + (drive.media ? mediaNames[drive.media]
      : drive.solidState ? 'SSD' : 'drive')).join(' + ')
    : storage && storage + ' GB storage';
  return [s.cpu?.model, s.gpu?.model ?? (s.gpu?.integrated ? 'Integrated GPU' : undefined),
    memory, drives].filter(Boolean).join(' · ');
}

function ConditionBadge({ l }: { l: Listing }) {
  if (l.conditionKnown === false) return <span className="badge badge-unknown">Condition unknown</span>;
  const cls = l.condition === 'for_parts' ? 'badge-broken' : l.condition.startsWith('used') ? 'badge-used' : l.condition.startsWith('refurb') ? 'badge-refurb' : 'badge-new';
  return <span className={`badge ${cls}`}>{CONDITION_LABELS[l.condition]}</span>;
}

function Terms({ listing }: { listing: Listing }) {
  const details = offerDetails({
    ...listing, city: listing.location?.city, country: listing.location?.country,
    subdivision: listing.location?.region, reserveMet: listing.auction?.reserveMet,
    pickupAvailable: listing.pickupAvailable && !listing.shipping.localPickupOnly,
  });
  const seller = [
    listing.seller.type !== 'unknown' && listing.seller.type,
    listing.seller.rating !== undefined && (listing.seller.rating * 100).toFixed(1) + '% seller rating',
    stockLabel(listing),
  ].filter(Boolean).join(' · ');
  const text = [seller, details].filter(Boolean).join(' · ');
  return text ? <div className="offer-meta">{text}</div> : null;
}

function SellerLink({ listing, live, children }: { listing: Listing; live: boolean; children: React.ReactNode }) {
  // Keep the source's variant selector and fragment. Comparison and
  // deduplication keys must never replace the shopper's destination.
  const href = live ? safeOutboundUrl(listing.url) : undefined;
  return href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <span>{children}</span>;
}

function SourceComparison({ group, live }: { group: ListingGroup; live: boolean }) {
  return (
    <details className="other-offers">
      <summary>Compare {group.sources.length} sources · {groupPrice(group)}</summary>
      <div>
        Matching listing page, title, seller label ({group.match.sellerLabel}) and condition.
        No differences in reported hardware or shipping.
        {group.match.gtin && ' GTIN ' + group.match.gtin + '.'}
      </div>
      {group.sources.map(offer => (
        <div className="source-offer" key={offer.id}>
          <SellerLink listing={offer} live={live}>{offer.provider.name} · {offer.externalId}</SellerLink>
          <div>{offer.seller.name} · {CONDITION_LABELS[offer.condition]}</div>
          <Terms listing={offer} />
          <QuoteComparison listing={offer} />
          <strong>{priceText(offer)}</strong> · {shippingText({ ...offer, totalPriceConverted: undefined })}
          <div>{auctionText(offer)}{offer.fetchedAt && <> · <time dateTime={offer.fetchedAt}>{new Date(offer.fetchedAt).toLocaleString()}</time></>}</div>
        </div>
      ))}
    </details>
  );
}

function RelatedOffer({ relation, live }: { relation: OfferRelation; live: boolean }) {
  const other = relation.other;
  return (
    <details className="other-offers">
      <summary>{relation.kind === 'possible_repost' ? 'Possible repost' : 'Matching product code'} · {other.provider.name}</summary>
      <div>{relationText(relation)}</div>
      <div>
        <SellerLink listing={other} live={live}>{other.cleanTitle || other.title}</SellerLink>
        <div>{other.seller.name ?? 'Seller unknown'} · {other.conditionKnown === false ? 'Condition unknown' : CONDITION_LABELS[other.condition]}</div>
        <Terms listing={other} />
        <QuoteComparison listing={other} />
        <strong>{priceText(other)}</strong> · {shippingText(other)}
        <div>{auctionText(other)}</div>
      </div>
    </details>
  );
}

export function ListingCard({ row, view, live, relation, installation }: {
  row: ResultRow; view: 'grid' | 'list'; live: boolean; relation?: OfferRelation; installation?: Installation;
}) {
  const listing = 'primary' in row ? row.primary : row;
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
        <Terms listing={listing} />
        <div className="offer-cost">
          <strong>{priceText(listing)}</strong>
          {delta !== undefined && delta > 8 && <span className="value-tag">{delta}% below item + shipping median</span>}
          <span>{shippingText(listing)}</span>
        </div>
        <QuoteComparison listing={listing} />
        <HardwareEvidence listing={listing} installation={installation} />
        <SystemConfiguration listing={listing} />
        {'primary' in row && <SourceComparison group={row} live={live} />}
        {relation && <RelatedOffer relation={relation} live={live} />}
      </div>
    </article>
  );
}
