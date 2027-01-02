import React from 'react';
import type { CatalogItem } from '../lib/catalog.js';
import { categories, dateLabel, price } from '../lib/market.js';

export function CatalogProduct({ row, date, revision }: { row: CatalogItem; date: string; revision?: string | undefined }) {
  const linked = /^N82E168\d{8}$/.test(row.item) && row.url === 'https://www.newegg.com/p/' + row.item;
  return <article className="catalog-product">
    <div>
      <small>{categories[row.category]} · {row.brand} · MPN {row.mpn}</small>
      <h2>{row.title}</h2>
      <p>{row.specs.join(' · ')}</p>
      {linked ? <a href={row.url} target="_blank" rel="noreferrer">Newegg item {row.item} ↗</a> : row.item}
      <details style={{overflowWrap: 'anywhere'}}>
        <summary>Source and revision<span className="catalog-sr"> for {row.mpn}</span></summary>
        <p><a href="https://techfuelhq.com/data/pc-parts-deal-finder/" target="_blank" rel="noreferrer">TechFuel HQ</a>
          {' '}· US Newegg catalog · {date} UTC deposit. USD catalog asks converted to cents.
          The publisher supplied these specifications. Stock, delivery and exact observation time are unverified.</p>
        <p>Selected edition SHA-256 {revision && /^[a-f0-9]{64}$/.test(revision) ? revision : 'unavailable'}</p>
      </details>
    </div>
    <div className="market-low">
      <b>{price(row.cents)}</b>
      <time dateTime={date}>{dateLabel(date)}</time>
      <details>
        <summary>Price history ({row.history.length})<span className="catalog-sr"> for {row.mpn}</span></summary>
        <ol>{row.history.map(point => <li key={point.date}>
          <time dateTime={point.date}>{dateLabel(point.date)}</time> {price(point.cents)}
        </li>)}</ol>
      </details>
    </div>
  </article>;
}
