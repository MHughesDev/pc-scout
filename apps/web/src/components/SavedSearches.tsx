import { AlertsInbox, AlertSettings } from './Alerts.js';
import { useEffect, useRef, useState } from 'react';
import type { SearchQuery } from '@pc-scout/core';
import { toSearchQuery, type DraftQuery } from '../lib/query.js';
import {
  availableSources, copyFilters, pageSize, pauseSchedule, readPage, removeSchedule, writeSchedule,
  type SavedPage, type SavedSearch, type Source,
} from '../lib/saved.js';
import './saved-searches.css';

const time = (ms: number | null) => ms === null ? '—' : new Date(ms).toLocaleString();

export function SavedSearches({ draft, onLoad }: { draft: DraftQuery; onLoad: (draft: DraftQuery) => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="saved-launch" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      Saved searches & alerts
    </button>
    {open && <Manager draft={draft} close={() => setOpen(false)} onLoad={onLoad} />}
  </>;
}

function Manager({ draft, close, onLoad }: { draft: DraftQuery; close: () => void; onLoad: (draft: DraftQuery) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceError, setSourceError] = useState(false);
  const [page, setPage] = useState<SavedPage>();
  const [offset, setOffset] = useState(0);
  const [revision, refresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<SavedSearch>();
  const allowed = availableSources(sources, draft);

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    fetch('/api/providers', { signal: controller.signal }).then(res => {
      if (!res.ok) throw new Error();
      return res.json();
    }).then(setSources).catch(() => { if (!controller.signal.aborted) setSourceError(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError('');
    readPage(offset, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!result.items.length && offset > 0) setOffset(0);
      else setPage(result);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [offset, revision]);

  async function save(action: () => Promise<void>, message: string) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await action();
      dialog.current?.scrollTo(0, 0);
      setNotice(message);
      setEditing(undefined);
      setSelected([]);
      setOffset(0);
      refresh(v => v + 1);
    } catch (err) {
      dialog.current?.scrollTo(0, 0);
      setError(err instanceof Error ? err.message : 'Could not save changes. Refresh to check status.');
    } finally {
      setSaving(false);
    }
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const query = editing?.query ?? { ...toSearchQuery(draft), mode: draft.mode, includeProviders: selected } as SearchQuery;
    void save(() => writeSchedule({
      name: String(data.get('name')).trim(), query,
      intervalMinutes: Number(data.get('interval')), enabled: data.has('enabled'),
    }, editing), editing ? 'Schedule updated.' : 'Saved on this server.');
  }

  return (
    <dialog ref={dialog} className="saved-dialog" aria-labelledby="saved-title" onClose={close}
      onCancel={e => { if (saving) e.preventDefault(); }}>
      <div className="saved-row">
        <h2 id="saved-title">Saved searches</h2>
        <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!page && !error && <p role="status">Reading local searches…</p>}
      {page && !page.workerEnabled && <p className="demo-banner">
        The background worker is off. Enabled searches will start when the server allows live collection.
      </p>}
      <AlertsInbox key={revision} />
      <fieldset disabled={saving || !page}>
        <form key={editing?.id ?? `new-${revision}`} onSubmit={submit} className="saved-form">
          <h3>{editing ? 'Edit schedule' : 'Save current filters'}</h3>
          {editing ? <div>Filters and sources will stay the same.</div> :
            <div>{draft.mode === 'pc' ? 'PCs' : draft.category ?? 'All parts'} · {draft.q.trim() || 'Any keywords'}</div>}
          <label>Name
            <input name="name" required maxLength={80} pattern=".*\S.*" defaultValue={editing?.name ?? draft.q.trim().slice(0, 80)} />
          </label>
          <label>Repeat every (minutes)
            <input name="interval" type="number" min="15" max="10080" required defaultValue={editing?.intervalMinutes ?? 60} />
          </label>
          {!editing && <>
            <strong>Free sources · {selected.length} of 20 selected</strong>
            {sourceError ? <p role="alert">Reopen this window to retry loading sources.</p> :
              <div className="saved-sources">
                {allowed.map(s => <label className="checkbox-row" key={s.id}>
                  <input type="checkbox" checked={selected.includes(s.id)}
                    disabled={selected.length >= 20 && !selected.includes(s.id)}
                    onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} />
                  {s.name}{s.readiness === 'needs_credentials' ? ' (needs credentials)' : ''}
                </label>)}
                {!allowed.length && (sources.length ? 'No eligible sources for these filters.' : 'Loading sources…')}
              </div>}
          </>}
          <label className="checkbox-row">
            <input name="enabled" type="checkbox" defaultChecked={editing?.enabled ?? false} />
            Allow recurring live requests to the selected sources
          </label>
          <small>The server stores these filters locally. Keep passwords and personal details out of search text.</small>
          <div className="saved-row">
            <button type="submit" disabled={!editing && !selected.length}>{editing ? 'Update schedule' : 'Save search'}</button>
            {editing && <button type="button" onClick={() => setEditing(undefined)}>Cancel</button>}
          </div>
        </form>
      </fieldset>
      <div className="saved-row">
        <h3>On this server {page && `(${page.total})`}</h3>
        <button type="button" disabled={saving} onClick={() => { setEditing(undefined); refresh(v => v + 1); }}>Refresh</button>
      </div>
      {page?.schedules && page.total > 0 && <section aria-label="Scheduled collection">
        <p>{page.schedules.due} due · {page.schedules.leased} running · {page.schedules.waiting} waiting for next interval
          {' · '}{page.schedules.delayed} delayed by a retry or request limit</p>
        {page.schedules.pageCheckpoints > 0 && <p>{page.schedules.pageCheckpoints} saved page checkpoints</p>}
        {!!(page.schedules.invalid || page.schedules.partial || page.schedules.failed) && <p>
          {page.schedules.invalid} invalid · {page.schedules.partial} partial · {page.schedules.failed} failed.
          Check saved filters, source access and collection quality before retrying.
        </p>}
      </section>}
      {page?.total === 0 && <p>No saved searches yet.</p>}
      {page?.items.map(item => {
        const copy = copyFilters(item.query);
        return <article key={item.id}>
          <strong>{item.name}</strong> · {item.status === 'invalid' ? 'Disabled (check filters and sources)' : item.enabled ? item.status : 'Paused'} · every {item.intervalMinutes} min
          <div>Last run {time(item.lastRunMs)} · Next due {time(item.nextRunMs)}</div>
          <div>{item.query.includeProviders?.join(', ')}</div>
          <div className="saved-row">
            <button type="button" disabled={saving || !copy} onClick={() => {
              if (copy) { onLoad(copy); dialog.current?.close(); }
            }}>Copy filters</button>
            <button type="button" disabled={saving} onClick={() => {
              setEditing(item);
              dialog.current?.scrollTo(0, 0);
            }}>Edit schedule</button>
            <button type="button" disabled={saving} onClick={() => {
              if (item.enabled || window.confirm('Allow recurring live collection from these sources?')) {
                void save(() => item.enabled ? pauseSchedule(item) : writeSchedule({ ...item, enabled: true }, item),
                  item.enabled ? 'Paused.' : 'Enabled.');
              }
            }}>{item.enabled ? 'Pause' : 'Enable'}</button>
            <button type="button" disabled={saving} onClick={() => {
              if (window.confirm(`Delete “${item.name}” and remove its schedule and local alerts?`)) void save(() => removeSchedule(item), 'Deleted.');
            }}>Delete</button>
          </div>
          <small>{copy ? 'Manual searches use all applicable sources.' : 'These filters require the API.'}</small>
          <AlertSettings key={item.revision} search={item} />
        </article>;
      })}
      {page && page.total > pageSize && <div className="saved-row">
        <button disabled={saving || !offset} onClick={() => setOffset(offset - pageSize)}>Previous</button>
        <span>{offset + 1}–{offset + page.items.length} of {page.total}</span>
        <button disabled={saving || offset + pageSize >= page.total} onClick={() => setOffset(offset + pageSize)}>Next</button>
      </div>}
    </dialog>
  );
}
