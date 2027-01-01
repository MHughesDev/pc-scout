import { useCallback, useEffect, useState } from 'react';
import { readInventory } from '../lib/inventory.js';

export function useReport<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readInventory<T>(url, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ url, data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ url, error: true }); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, retry]);
  const refresh = useCallback(() => setRetry(n => n + 1), []);
  const current = result?.url === url;
  const error = current && result?.error;
  return {
    refresh,
    data: current ? result?.data : undefined,
    prior: result?.data,
    status: error ? <p role="alert">Could not load the market archive. <button onClick={() => {
      setResult(undefined); setRetry(n => n + 1);
    }}>Retry</button></p> : !current ? <p role="status">Loading historical prices…</p> : null,
  };
}
