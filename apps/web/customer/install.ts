import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

interface InstallRequest extends Event {
  prompt(): Promise<unknown>;
}
const native = Capacitor.isNativePlatform();
const standalone = matchMedia('(display-mode: standalone)');
function installed() {
  return native || standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

// Loaded once before React mounts. A browser may fire the install event before the first effect.
let pending: InstallRequest | undefined;
if (!native) {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    pending = e as InstallRequest;
    window.dispatchEvent(new Event('scout-install-ready'));
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => console.warn('PC Scout offline preview unavailable.'));
    }, { once: true });
  }
}

export function useInstall() {
  const [isInstalled, setInstalled] = useState(installed);
  const [canPrompt, setReady] = useState(Boolean(pending));
  useEffect(() => {
    const ready = () => setReady(Boolean(pending));
    const update = () => setInstalled(installed());
    const done = () => {
      pending = undefined;
      setInstalled(true);
      setReady(false);
    };
    window.addEventListener('scout-install-ready', ready);
    window.addEventListener('appinstalled', done);
    standalone.addEventListener('change', update);
    ready();
    return () => {
      window.removeEventListener('scout-install-ready', ready);
      window.removeEventListener('appinstalled', done);
      standalone.removeEventListener('change', update);
    };
  }, []);
  async function promptInstall() {
    const request = pending;
    pending = undefined;
    setReady(false);
    if (!request) return false;
    try { await request.prompt(); return true; } catch { return false; }
  }
  return { native, installed: isInstalled, canPrompt, promptInstall };
}
