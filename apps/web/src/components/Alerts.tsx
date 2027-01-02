import { useEffect, useState } from 'react';
import { evidenceLabel, reasonLabel, type Replay, localAlerts, timeInput, utcMinutes, type Inbox, type Notice, type Settings } from '../lib/alerts.js';
import type { SavedSearch } from '../lib/saved.js';
import { formatPrice, safeOutboundUrl } from '../lib/format.js';

const labels = {
  new: 'New match', target: 'Target reached', restock: 'Stock returned', drop: 'Price dropped', deadline: 'Auction deadline',
};
const bases = { item: 'item price', shipped: 'with shipping', bid: 'bid when checked', auction: 'auction amount' };

function PriceChange({ change }: Pick<Notice, 'change'>) {
  const price = (amount: number) => formatPrice({ amount, currency: change.currency });
  return <div>
    {change.prior !== undefined && change.prior > change.amount && <>{price(change.prior)} → </>}
    {price(change.amount)} {change.currency} · {bases[change.basis]}
    {change.deadline !== undefined && <> · Scheduled end {new Date(change.deadline).toLocaleString()}</>}
  </div>;
}

function ListingLink({ item }: { item: Notice }) {
  const link = safeOutboundUrl(item.latestUrl);
  return <>
    {item.title}
    {item.provider === 'bidprowl' && ' · Whole lot'}
    {link && <> · <a href={link} target="_blank" rel="noreferrer noopener">Latest listing ↗</a></>}
  </>;
}

function InboxPage() {
  const [page, setPage] = useState<Inbox>();
  const [replay, setReplay] = useState<Replay>();
  const [cursor, setCursor] = useState('');
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setPage(undefined);
    const query = cursor ? '?before=' + encodeURIComponent(cursor) : '';
    setReplay(undefined);
    async function load() {
      if (!cursor) {
        const result = await localAlerts<Replay>('inbox/replay', { method: 'POST', signal: controller.signal });
        if (!controller.signal.aborted) setReplay(result);
      }
      return localAlerts<Inbox>('inbox' + query, { signal: controller.signal });
    }
    load()
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [cursor, revision]);

  async function read(id: number) {
    try {
      await localAlerts('inbox/' + id + '/read', { method: 'POST' });
      setPage(p => p && ({ ...p, items: p.items.map(item => item.id === id ? { ...item, read: true } : item) }));
    } catch { setError('Unable to mark the alert as read.'); }
  }

  return <>
    <div className="saved-row">
      <h3>Price and stock history</h3>
      <button type="button" onClick={() => { setCursor(''); refresh(v => v + 1); }}>Refresh latest</button>
    </div>
    <small>Snapshots from your saved searches. Check current availability and final costs separately.</small>
    {replay?.more && <p role="status">More reminders are due. Refresh latest to check the next 100.</p>}
    {replay && replay.deferred > 0 && <p role="status">{replay.deferred} held for quiet hours in this check.</p>}
    {page?.audit && <details>
      <summary>Withheld reminders · {page.audit.reduce((n, row) => n + row.events, 0)}</summary>
      <small>Retained history across saved searches. Retracted reminders changed before delivery.
        Suppressed reminders failed a later eligibility check.</small>
      <ul>{page.audit.map(row => <li key={row.disposition + row.reason}>
        {row.events} {row.disposition} · {reasonLabel(row.reason)}
      </li>)}</ul>
    </details>}
    {error && <p role="alert">{error}</p>}
    {!page && !error && <p role="status">Loading local alerts…</p>}
    {page?.items.length === 0 && <p>No alerts here yet. Set alert rules on an enabled search below.</p>}
    {page?.items.map(item => <article key={item.id}>
      <div className="saved-row">
        <strong>{labels[item.change.kind]}</strong> · {item.name}
        {!item.read && <button type="button" onClick={() => void read(item.id)}>Mark read</button>}
      </div>
      <ListingLink item={item} />
      <PriceChange change={item.change} />
      {item.change.processedMs !== undefined && item.change.processedMs > item.observedMs &&
        <small>Delayed local notice · delivered {new Date(item.change.processedMs).toLocaleString()}</small>}
      <small>{item.provider} · observed {new Date(item.observedMs).toLocaleString()} · {evidenceLabel(item)}</small>
    </article>)}
    {page?.next && <button type="button" onClick={() => setCursor(page.next!)}>Older alerts</button>}
  </>;
}

export function AlertsInbox() {
  const [open, setOpen] = useState(false);
  return <details className="local-alerts" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Local alert inbox</summary>
    {open && <InboxPage />}
  </details>;
}

export function AlertSettings({ search }: { search: SavedSearch }) {
  const [open, setOpen] = useState(false);
  return <details className="local-alerts" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Alert rules</summary>
    {open && <Rules search={search} />}
  </details>;
}

function Rules({ search }: { search: SavedSearch }) {
  const path = encodeURIComponent(search.id) + '/alerts';
  const [settings, setSettings] = useState<Settings>();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    localAlerts<Settings>(path, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (result.searchRevision !== search.revision) throw new Error('Refresh the saved searches list.');
        setSettings(result);
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path, search.revision]);

  async function apply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const numeric = (key: string) => data.get(key) ? Number(data.get(key)) : null;
    const rule = {
      enabled: data.has('enabled'), newOffers: data.has('newOffers'), restocks: data.has('restocks'),
      dropPercent: numeric('drop'), target: numeric('target'), deadlineMinutes: numeric('lead'),
      cooldownMinutes: numeric('cooldown'), quietStart: utcMinutes(String(data.get('start'))),
      quietEnd: utcMinutes(String(data.get('end'))),
    };
    setError('');
    setSaved(false);
    setSaving(true);
    try {
      const result = await localAlerts<Settings>(path, { method: 'PUT', body: JSON.stringify({ ...settings, rule }) });
      setSettings(result);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change alert rules.');
    } finally { setSaving(false); }
  }

  const rule = settings?.rule;
  return <>
    {error && <p role="alert">{error}</p>}
    {!rule && !error && <p role="status">Loading rules…</p>}
    {rule && <form key={settings?.revision} onSubmit={apply} onChange={() => setSaved(false)}>
      <fieldset className="saved-form" disabled={saving}>
        <label className="checkbox-row"><input type="checkbox" name="enabled" defaultChecked={rule.enabled} />Enable local alerts</label>
        <small>{search.enabled ? 'Changes come from scheduled checks.' : 'This search is paused.'} No extra requests or messages are sent.</small>
        <label className="checkbox-row"><input type="checkbox" name="newOffers" defaultChecked={rule.newOffers} />New matching listings</label>
        <label className="checkbox-row"><input type="checkbox" name="restocks" defaultChecked={rule.restocks} />Confirmed returns to stock</label>
        <label>Drop (%)<input type="number" name="drop" min={0} max={99} defaultValue={rule.dropPercent ?? ''} /></label>
        <label>Target ({search.query.currency ?? 'USD'})<input type="number" name="target" min={0.0001} max={1e9} step="any" defaultValue={rule.target ?? ''} /></label>
        <label>Auction lead (min)<input type="number" name="lead" min={1} max={10080} defaultValue={rule.deadlineMinutes ?? ''} /></label>
        <small>Leave a field blank to disable it. Drops and targets use {search.query.includeShippingInPrice ? 'known item and shipping costs' : 'item prices'} in the selected currency. Bids are excluded.</small>
        <label>Cooldown (min)<input type="number" name="cooldown" min={0} max={10080} defaultValue={rule.cooldownMinutes} required /></label>
        <label>Quiet from (UTC)<input type="time" name="start" defaultValue={timeInput(rule.quietStart)} /></label>
        <label>Until (UTC)<input type="time" name="end" defaultValue={timeInput(rule.quietEnd)} /></label>
        <button type="submit">Save alert rules</button>
      </fieldset>
    </form>}
    {saved && <p role="status">Alert rules saved.</p>}
  </>;
}
