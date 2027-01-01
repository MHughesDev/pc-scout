import React, { useState } from 'react';
import { observedAt } from '../lib/inventory.js';
import { useReport } from './useMarketReport.js';

interface Range { from: string; through: string; days: number }
interface Updates {
  enabled: boolean;
  state: string;
  next: number | null;
  attempted: number | null;
  lastVerified: number | null;
  verifiedDay: string | null;
  lastAddition: number | null;
  retryAfter: number | null;
  history: Range & {
    backfill: 'full_archive' | 'latest_only'; missing: Range[]; pending: Range | null;
    incomplete: boolean; published: string | null; collected: number | null;
  };
}

function range(r: Range) {
  return r.days === 1 ? r.from : r.from + ' to ' + r.through + ' (' + r.days + ' days)';
}

interface SellerReport extends Pick<Updates, 'enabled' | 'state' | 'lastVerified' | 'verifiedDay' | 'next' | 'retryAfter'> {
  ready: boolean; day: string; eligible: number; collected: number | null;
  resolved: number | null; distinct: number | null; withheld: number | null;
}

export function SellerStatus({ data }: { data: SellerReport }) {
  return <>
    <p><strong>Seller IDs · {data.day}</strong> · Automatic checks {data.enabled ? 'on' : 'off'} · Last result {data.state}
      {data.enabled && !data.ready && ' · Waiting for today’s storage archive'}
      {data.ready && data.next !== null && ' · Next check from ' + observedAt(data.next)}
      {data.retryAfter !== null && ' · Publisher cooldown until ' + observedAt(data.retryAfter)}</p>
    <p>{data.resolved === null ? 'No seller ID release for this date.' :
      <>{data.resolved} of {data.eligible} accepted prices identified · {data.distinct} distinct seller item IDs
        {' · '}{data.withheld} withheld</>}
      {data.collected !== null && ' · Collected ' + observedAt(data.collected)}
      {' · '}Last verified download {data.lastVerified === null ? 'unknown' :
        observedAt(data.lastVerified) + ' for ' + data.verifiedDay}</p>
    <p>1TB.us replaces the seller ID file daily. A later price archive cannot recover missed identifiers.</p>
  </>;
}

function StorageDetails() {
  const ids = useReport<SellerReport>('/api/market/daily/identifiers');
  return <Details source="storage" ids={ids} />;
}

function Details({ source, ids }: { source: string; ids?: ReturnType<typeof useReport<SellerReport>> }) {
  const { data, refresh, status } = useReport<Updates>('/api/market/daily/' + source);
  if (!data) return status;
  const { history } = data;
  const canRecover = history.backfill === 'full_archive';
  return <>
    <p>Automatic checks {data.enabled ? 'on' : 'off'} · Last result {data.state}
      {data.attempted !== null && ' · Attempted ' + observedAt(data.attempted)}
      {data.next !== null && ' · Next check from ' + observedAt(data.next)}
      {data.retryAfter !== null && ' · Publisher cooldown until ' + observedAt(data.retryAfter)}</p>
    <p>Last verified download {data.lastVerified === null ? 'unknown' :
      observedAt(data.lastVerified) + ' for ' + data.verifiedDay}
      {data.lastAddition !== null && ' · Last addition ' + observedAt(data.lastAddition)}</p>
    <p>Validated through {history.through} · {history.days} loaded {history.days === 1 ? 'day' : 'days'}
      {history.published && ' · Published ' + observedAt(Date.parse(history.published))}
      {history.collected !== null && ' · Collected ' + observedAt(history.collected)}</p>
    {history.incomplete && <p>Some files were omitted or could not be read. Gap counts are withheld.</p>}
    {history.missing.length > 0 && <p>Missing between releases · {history.missing.map(range).join(', ')}</p>}
    {history.pending && <p>Full UTC days since the latest release · {range(history.pending)}</p>}
    <p>{canRecover ? 'The next complete publisher archive can recover missed days.' :
      'The publisher replaces the file. Gaps between retained releases may be permanent.'}
      {' '}A verified download cannot establish seller stock or a live price.</p>
    {ids && (ids.data ? <SellerStatus data={ids.data} /> : ids.status)}
    <button type="button" onClick={() => { refresh(); ids?.refresh(); }}>Refresh local status</button>
  </>;
}

export function DailyUpdates({ source }: { source: 'catalog' | 'storage' }) {
  const [open, setOpen] = useState(false);
  return <details className="market-updates" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Update schedule and missing days</summary>
    {open && (source === 'storage' ? <StorageDetails /> : <Details source={source} />)}
  </details>;
}
