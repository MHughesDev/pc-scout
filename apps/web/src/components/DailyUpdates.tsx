import { useState } from 'react';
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

function Details({ source }: { source: string }) {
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
    <button type="button" onClick={refresh}>Refresh local status</button>
  </>;
}

export function DailyUpdates({ source }: { source: 'catalog' | 'storage' }) {
  const [open, setOpen] = useState(false);
  return <details className="market-updates" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Update schedule and missing days</summary>
    {open && <Details source={source} />}
  </details>;
}
