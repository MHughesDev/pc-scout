import { useEffect, useRef, useState } from 'react';
import { categories, createUSLookup, USLookupError, type Product, type Products, type Quote, type Stores } from '../lib/us-lookup.js';
import './uk-lookup.css';

const lookup = createUSLookup();
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function USLookup() {
  const [open, setOpen] = useState(false);
  return <>
    <button className="uk-launch us-launch" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      US prices · USD · CheapSetup
    </button>
    {open && <LookupDialog close={() => setOpen(false)} />}
  </>;
}

function Price({ item }: { item: Quote }) {
  return <div>
    <strong>{item.price === undefined ? 'See price on CheapSetup' : usd.format(item.price)}</strong>
    {' · '}{item.store}{item.seller && ' · Sold by ' + item.seller}
    <div><small>Reported in stock <time dateTime={item.checkedAt}>{new Date(item.checkedAt).toLocaleString()}</time></small></div>
  </div>;
}

function LookupDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController>();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Products>();
  const [detail, setDetail] = useState<{ id: string; data: Stores }>();
  const [error, setError] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);

  function reset() {
    setConsent(false);
    setResults(undefined);
    setDetail(undefined);
    setError('');
  }

  async function check(product?: Product) {
    if (pending.current || (!product && !consent)) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setConsent(false);
    setDetail(undefined);
    setError('');
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      if (product) {
        // Only a direct click on a returned product can initiate this second request.
        const data = await lookup.details(product, true, controller.signal);
        if (!controller.signal.aborted) setDetail({ id: product.id, data });
      } else {
        setResults(undefined);
        const data = await lookup.search(query, category, consent, controller.signal);
        if (!controller.signal.aborted) setResults(data);
      }
    } catch (e) {
      setError(controller.signal.aborted ? 'Lookup cancelled or timed out.'
        : e instanceof USLookupError ? e.message : 'Could not reach PC Scout or read US prices.');
    } finally {
      clearTimeout(timeout);
      pending.current = undefined;
      setBusy(false);
    }
  }

  return <dialog className="uk-dialog us-dialog" ref={dialog} aria-labelledby="us-title" onClose={close}
    onCancel={() => pending.current?.abort()}>
    <header>
      <h2 id="us-title">US prices in USD</h2>
      <button type="button" onClick={() => { pending.current?.abort(); dialog.current?.close(); }}>Close</button>
    </header>
    <p>Read-only lookup in live mode. Closing this window clears your results. Prices exclude tax and shipping.</p>
    <form onSubmit={event => { event.preventDefault(); void check(); }} autoComplete="off">
      <label htmlFor="us-part">Part name or model number</label>
      <input type="search" id="us-part" value={query} placeholder="e.g. DDR5 2x16" disabled={busy} required
        minLength={2} maxLength={100} onChange={e => { reset(); setQuery(e.target.value); }} />
      <select aria-label="US product category" disabled={busy} value={category}
        onChange={e => { reset(); setCategory(e.target.value); }}>
        <option value="">All PC categories</option>
        {Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <label className="uk-consent">
        <input type="checkbox" checked={consent} disabled={busy || query.trim().length < 2}
          onChange={e => setConsent(e.target.checked)} />
        Send this term and category to CheapSetup once. The service will see your IP address.
      </label>
      <button type="submit" disabled={busy || !consent}>Look up US prices</button>
    </form>
    <p role="status">{busy ? 'Checking CheapSetup…' : results &&
      <>Showing {results.products.length} of {results.returned} returned, from {results.total} catalog matches.
        {results.correction && ' CheapSetup searched for “' + results.correction + '”.'}</>}</p>
    {error && <p role="alert">{error}</p>}
    {results && <>
      <p><a href="https://cheapsetup.com/mcp" target="_blank" rel="noopener noreferrer">CheapSetup</a>
        {' · '}Only in-stock results checked within 24 hours. Some prices are visible only on the comparison page.
        CheapSetup may earn a commission on store links.</p>
      {results.products.length > 0 && <p>Check stores sends the selected ID once. Compare the exact variant and kit size.</p>}
      <ul>{results.products.map(product => {
        const more = detail?.id === product.id ? detail.data : undefined;
        return <li key={product.id}>
          <a href={product.url} target="_blank" rel="noopener noreferrer">{product.name} ↗</a>
          <Price item={product} />
          <button type="button" disabled={busy} onClick={() => void check(product)}>Check stores on CheapSetup</button>
          {more && <section className="us-stores">
            <strong>{more.model ? 'Related model variants' : 'Product offers'}</strong>
            <p>{more.offers.length} of {more.returned} store results shown.
              {more.model && ' Listings can differ from the selected product.'}</p>
            <ul>{more.offers.map((offer, index) => <li key={index}>
              {offer.name}
              <Price item={offer} />
            </li>)}</ul>
          </section>}
        </li>;
      })}</ul>
    </>}
  </dialog>;
}
