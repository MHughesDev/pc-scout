import { useState } from 'react';
import type { MerchantDepthReport } from '@pc-scout/core';
import { num, rate } from '../lib/data-health.js';

const labels = { zero: 'No known seller', one: 'One seller', multiple: 'Multiple sellers' } as const;

export function MerchantDepth({ report }: { report: MerchantDepthReport }) {
  const [filter, setFilter] = useState<keyof typeof labels>('multiple');
  const [product, setProduct] = useState<number>();
  if (!report) return <p>Merchant coverage unavailable.</p>;
  const group = report.groups[filter];
  const selected = group.examples.find(p => p.productId === product) ?? group.examples[0];
  return <section aria-labelledby="merchant-heading">
    <h3 id="merchant-heading">Competing offers</h3>
    {!report.products ? <p>No canonical products to compare.</p> : <>
      <p>{num(report.priced)} products have a verified fixed ask. {num(report.unpriced)} have none.
        Comparisons require a matching variant, pack, condition, market and currency.</p>
      <dl className="dh-details">
        <div><dt>Multiple providers</dt><dd>{num(report.competingProviders)} products</dd></div>
        <div><dt>Distinct stores or same-market sellers</dt><dd>{num(report.independentCompetition)} products</dd></div>
        <div><dt>Comparable delivered quotes</dt><dd>{report.deliveredCompetition === null ? '—' : num(report.deliveredCompetition) + ' products'}</dd></div>
        <div><dt>Direct store asks</dt><dd>{num(report.direct)}</dd></div>
        <div><dt>Marketplace asks with seller IDs</dt><dd>{num(report.marketplace)}</dd></div>
        <div><dt>Unknown seller</dt><dd>{num(report.unknown)} / {num(report.asks)} · {rate(report.unknown, report.asks)}</dd></div>
      </dl>
      <p>{num(report.withheld)} asks lack comparable terms or identity evidence.{' '}
        {report.incompleteDelivery === null ? 'Delivery costs unavailable.' :
          num(report.incompleteDelivery) + ' comparable asks lack a complete delivery quote.'}</p>
      <div className="dh-row dh-tabs" role="group" aria-label="Known sellers per product">
        {(Object.keys(labels) as (keyof typeof labels)[]).map(key => <button key={key} aria-pressed={filter === key}
          onClick={() => { setFilter(key); setProduct(undefined); }}>
          {labels[key]} · {num(report.groups[key].total)}
        </button>)}
      </div>
      <p>Counts use the largest comparable group per product. Different feeds can represent the same business.
        A delivery comparison requires complete quotes for one pack to the same destination.</p>
      {!selected ? <p role="status">No products in this group.</p> : <>
        <div className="dh-row">
          <label>Inspect product <select value={selected.productId} onChange={e => setProduct(Number(e.target.value))}>
            {group.examples.map(p => <option key={p.productId} value={p.productId}>#{p.productId}</option>)}
          </select></label>
          <small>First {num(group.examples.length)} of {num(group.total)} products by local ID</small>
        </div>
        <div aria-live="polite">
          <p>Product #{selected.productId} · {selected.asks} verified asks · {selected.unknown} unknown sellers · {selected.comparable} comparable asks</p>
          <dl className="dh-details">
            <div><dt>Seller accounts or stores</dt><dd>{selected.sellers}</dd></div>
            <div><dt>Providers</dt><dd>{selected.providers}</dd></div>
            <div><dt>Distinct within one market or direct stores</dt><dd>{selected.independent}</dd></div>
            <div><dt>Sellers with complete quotes</dt><dd>{report.deliveredCompetition === null ? '—' : selected.delivered}</dd></div>
          </dl>
          {!selected.sellers && <small>{!selected.asks ? 'Check freshness and source access for this product.' :
            'Review seller attribution and missing or conflicting product details.'}</small>}
        </div>
      </>}
    </>}
  </section>;
}
