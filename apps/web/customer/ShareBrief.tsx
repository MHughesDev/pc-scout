import { useEffect, useRef, useState } from 'react';
import { Share } from '@capacitor/share';
import { samples, type Scenario } from './samples';

// Only sample requirements belong in the preview. A Quote or a user record is never passed through.
export function ShareBrief({ scenario, quantity }: { scenario: Scenario; quantity: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [canShare, setCanShare] = useState(false);
  const [status, setStatus] = useState('');
  const sample = samples[scenario];
  const text = ['PC Scout sample request', quantity + ' × ' + sample.name, sample.spec,
    'Please confirm the exact model, pack size, shipping and tax.'].join('\n');
  useEffect(() => {
    void Share.canShare().then(result => setCanShare(result.value)).catch(() => setCanShare(false));
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied.');
    } catch {
      setStatus('Select the text above to copy it manually.');
    }
  }
  async function share() {
    try {
      await Share.share({ title: 'PC Scout sample request', text });
      dialog.current?.close();
    } catch {
      setStatus('Sharing closed. You can still copy the text.');
    }
  }
  return <>
    <button className="brief-button" onClick={() => { setStatus(''); dialog.current?.showModal(); }}>Share part request</button>
    <dialog className="brief" ref={dialog} aria-labelledby="brief-title">
      <div className="bar">
        <h2 id="brief-title">Share part request</h2>
        <button onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p>Only this text will be shared. Your quotes and saved offers stay private.</p>
      <p className="brief-text">{text}</p>
      <div className="bar">
        <button className="brief-button" onClick={copy}>Copy text</button>
        {canShare && <button className="brief-button" onClick={share}>Share…</button>}
      </div>
      <p role="status">{status}</p>
    </dialog>
  </>;
}
