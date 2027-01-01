import { useEffect, useRef, useState } from 'react';
import { createUKLookup, UKLookupError, type UKResults } from '../lib/uk-lookup.js';
import './uk-lookup.css';

const lookup = createUKLookup();
const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

export function UKLookup() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="uk-launch" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      UK prices · GBP · Experimental
    </button>
    {open && <LookupDialog close={() => setOpen(false)} />}
  </>;
}

function LookupDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController>();
  const [query, setQuery] = useState('');
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<UKResults>();
  const [error, setError] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current || !allowed || query.trim().length < 2) return;
    const controller = new AbortController();
    pending.current = controller;
    setAllowed(false);
    setError('');
    setResults(undefined);
    setBusy(true);
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await lookup(query, allowed, controller.signal);
      if (!controller.signal.aborted) setResults(response);
    } catch (err) {
      setError(controller.signal.aborted ? 'Lookup cancelled or timed out.'
        : err instanceof UKLookupError ? err.message : 'Could not reach PC Scout or read UK prices. Please try again later.');
    } finally {
      clearTimeout(timeout);
      pending.current = undefined;
      setBusy(false);
    }
  }

  return <dialog className="uk-dialog" ref={dialog} aria-labelledby="uk-title" onClose={close}
    onCancel={() => pending.current?.abort()}>
    <header>
      <h2 id="uk-title">UK prices in GBP</h2>
      <button type="button" onClick={() => { pending.current?.abort(); dialog.current?.close(); }}>Close</button>
    </header>
    <p><strong>Experimental</strong> · Requires live mode. PC Scout keeps this lookup separate from US searches
      and clears it when you close this window.</p>
    <form onSubmit={submit} autoComplete="off">
      <label htmlFor="uk-part">Part name or number</label>
      <input id="uk-part" type="search" placeholder="e.g. Ryzen 7 9800X3D" required minLength={2} maxLength={100}
        value={query} disabled={busy} onChange={e => {
          setQuery(e.target.value);
          setAllowed(false);
          setResults(undefined);
          setError('');
        }} />
      <label className="uk-consent">
        <input type="checkbox" checked={allowed} disabled={busy || query.trim().length < 2}
          onChange={e => setAllowed(e.target.checked)} />
        Send this part query to VantaSpec once. The service will see your IP address.
      </label>
      <button type="submit" disabled={busy || !allowed}>Look up UK prices</button>
    </form>
    <p role="status">
      {busy && 'Checking UK prices…'}
      {results && (results.offers.length
        ? results.offers.length + (results.offers.length === 1 ? ' offer' : ' offers') + ' reported in stock.'
        : 'No eligible UK offers found.')}
      {results && results.skipped > 0 && ' Some results lacked a recent, verifiable GBP offer or a supported link.'}
    </p>
    {error && <p role="alert">{error}</p>}
    {results && <>
      <p><a href="https://vantaspec.com/" target="_blank" rel="noopener noreferrer">VantaSpec</a>
        {' · '}{results.attribution}</p>
      {results.offers.length > 0 && <>
        <p>Up to five matches. Prices can change and may exclude delivery.
          Retailer links are tracked and may earn VantaSpec a commission.</p>
        <ul>{results.offers.map(offer => <li key={offer.url}>
          <a href={offer.url} target="_blank" rel="noopener noreferrer">{offer.name}</a>
          <div><strong>{gbp.format(offer.price)}</strong>{' · '}
            <a href={offer.buyUrl} target="_blank" rel="sponsored noopener noreferrer">View at {offer.retailer}</a>
          </div>
          <small>Checked <time dateTime={offer.checkedAt}>{new Date(offer.checkedAt).toLocaleString()}</time></small>
        </li>)}</ul>
      </>}
    </>}
  </dialog>;
}
