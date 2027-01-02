import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Hardware, Icon, Logo } from './illustrations';
import { useInstall } from './install';
import { compare, money, samples, type Quote, type Scenario } from './samples';
import './customer.css';

function Install() {
  const { installed, canPrompt, promptInstall, native } = useInstall();
  const dialog = useRef<HTMLDialogElement>(null);
  if (installed || native) return null;
  async function install() {
    if (canPrompt) {
      try {
        await promptInstall();
        return;
      } catch {
        // A browser may withdraw a previously available install prompt.
      }
    }
    dialog.current?.showModal();
  }
  return <>
    <button className="install" onClick={install}><Icon name="install" /> Install app</button>
    <dialog aria-labelledby="install-title" ref={dialog}>
      <div className="bar">
        <h2 id="install-title">Install PC Scout</h2>
        <button onClick={() => dialog.current?.close()} aria-label="Close instructions"><Icon name="close" /></button>
      </div>
      <h3>iPhone or iPad</h3>
      <p>In Safari, open the Share menu and select Add to Home Screen. Turn on Open as Web App if offered, then tap Add.</p>
      <h3>Android</h3>
      <p>In Chrome, open the menu and choose Add to Home screen or Install app.</p>
      <h3>Desktop</h3>
      <p>Look for the install icon in Chrome or Edge’s address bar. In Safari on Mac, choose File → Add to Dock.</p>
      <p>If installation is unavailable, bookmark this page to return in your browser.</p>
    </dialog>
  </>;
}

function Offline() {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return <div role="status">{offline && <p className="offline">Offline · You can still compare the sample offers.</p>}</div>;
}

function QuoteRow({ quote, saved, toggle, showPart }: {
  quote: Quote; saved: boolean; toggle: () => void; showPart: boolean;
}) {
  const { seller, unit, reason, subtotal, shipping, tax, total, quantity, bid, mismatch, scenario } = quote;
  return <li className="offer">
    <button className="bookmark" aria-label={(saved ? 'Remove ' : 'Save ') + seller}
      aria-pressed={saved} onClick={toggle}><Icon name="saved" solid={saved} /></button>
    <details>
      <summary>
        <span className="seller">{seller}
          {showPart && <small>{quantity} × {samples[scenario].name}</small>}
          <small className={total === null ? '' : 'eligible'}>{reason}</small>
        </span>
        <span className="price">{money(total ?? unit)}
          {total === null && <small>{bid ? 'Current bid' : 'Per item'}</small>}
        </span>
        <Icon name="down" />
      </summary>
      <div className="breakdown">
        {mismatch ? <p>{mismatch} Excluded from the ranking.</p>
          : bid ? <p>This is the current bid for one kit. The final price and delivery charges are unknown.</p>
          : <>
            <dl>
              <div><dt>{quantity} × {money(unit)}</dt><dd>{money(subtotal)}</dd></div>
              <div><dt>Shipping</dt><dd>{shipping === null ? 'Unknown' : money(shipping)}</dd></div>
              <div><dt>Sample tax (8%)</dt><dd>{tax === null ? 'Unknown' : money(tax)}</dd></div>
              <div><dt>Delivered total</dt><dd>{total === null ? 'Incomplete' : money(total)}</dd></div>
            </dl>
            {total === null && <p>Shipping affects the tax in this example. Both must be known before ranking this quote.</p>}
            {quote.bulkUnit !== undefined && <p>For two or more kits, this supplier charges {money(quote.bulkUnit)} per kit.</p>}
          </>}
      </div>
    </details>
  </li>;
}

function App() {
  const [scenario, setScenario] = useState<Scenario>('memory');
  const [quantity, setQuantity] = useState(1);
  const [saved, setSaved] = useState<Quote[]>([]);
  const [savedView, setSavedView] = useState(false);
  const sample = samples[scenario];
  const quotes = compare(scenario, quantity);
  const ranked = quotes.filter(q => q.total !== null);
  const [first, second] = ranked;
  const difference = first?.total != null && second?.total != null ? second.total - first.total : null;
  function toggle(quote: Quote) {
    setSaved(list => list.some(q => q.seller === quote.seller && q.quantity === quote.quantity)
      ? list.filter(q => q.seller !== quote.seller || q.quantity !== quote.quantity)
      : [...list, quote]);
  }
  return <>
    <header>
      <div className="frame top">
        <div className="brand"><Logo /> PC Scout</div>
        <nav aria-label="Workspace">
          <button aria-pressed={!savedView} onClick={() => setSavedView(false)}><Icon name="compare" />Compare</button>
          <button aria-pressed={savedView} onClick={() => setSavedView(true)}>
            <Icon name="saved" />Saved <span className="count">{saved.length}</span>
          </button>
        </nav>
        <Install />
      </div>
    </header>
    <Offline />
    <main className="frame">
      <div className="heading">
        <div>
          <p className="label">Demo · Fictional US quotes</p>
          <h1>{savedView ? 'Saved quotes' : 'Compare hardware'}</h1>
        </div>
        {!savedView && <div className="switch" role="group" aria-label="Hardware">
          <button aria-pressed={scenario === 'memory'} onClick={() => setScenario('memory')}>Memory</button>
          <button aria-pressed={scenario === 'graphics'} onClick={() => setScenario('graphics')}>Graphics</button>
        </div>}
      </div>
      <div className={savedView ? 'shortlist' : 'workspace'}>
        {!savedView && <section className="panel focus" aria-label="Requested hardware">
          <div className="plate">
            <Hardware scenario={scenario} />
            <div className="bar">
              <div><h2>{sample.name}</h2><p>{sample.spec}</p></div>
              <label>Quantity
                <select value={quantity} onChange={e => setQuantity(Number(e.target.value))}>
                  {[1, 2, 5].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className="best" aria-live="polite">
            <p className="label"><Icon name="check" />Lowest delivered total</p>
            {first?.total != null ? <>
              <div className="bar"><strong>{money(first.total)}</strong><b>{first.seller}</b></div>
              <p>{quantity} × {money(first.unit)} + {money(first.shipping!)} shipping + {money(first.tax!)} tax</p>
              {difference !== null && second && <p className="difference">{money(difference)} less than {second.seller} for this order.</p>}
            </> : <p>No complete quotes for this part.</p>}
          </div>
        </section>}
        <section className="panel listing" aria-label={savedView ? 'Shortlist' : 'Sample offers'}>
          <div className="list-head">
            <div className="bar">
              <h2>{savedView ? 'Your shortlist' : 'Supplier offers'}</h2>
              <span className="unit">{savedView ? 'USD' : ranked.length + ' of ' + quotes.length + ' ranked'}</span>
            </div>
            <p>{savedView ? 'Saved samples stay here until you reload or close this session.' : 'Open a row for costs. Bookmark an offer to save it.'}</p>
          </div>
          {savedView && !saved.length && <div className="empty">
            <Icon name="saved" /><h3>No saved quotes yet</h3>
            <button onClick={() => setSavedView(false)}>Compare offers</button>
          </div>}
          <ul>{(savedView ? saved : quotes).map(quote => <QuoteRow key={quote.seller + quote.quantity}
            quote={quote} showPart={savedView} toggle={() => toggle(quote)}
            saved={saved.some(q => q.seller === quote.seller && q.quantity === quote.quantity)} />)}</ul>
        </section>
      </div>
      <aside>{savedView ? 'Each bookmark keeps the quantity you picked. Remove it using the filled bookmark.'
        : 'Ranking includes only matching, fixed-price offers with known shipping and tax. Try a different quantity to compare bulk rates and shared shipping.'}</aside>
    </main>
    <footer className="frame">PC Scout preview · All figures are fictional and shown in USD. Live searches and subscriptions are unavailable.</footer>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
