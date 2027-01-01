import { useCallback, useEffect, useRef, useState } from 'react';
import type { SearchQuery } from '@pc-scout/core';
import { startSearch, streamSearch } from '../lib/api.js';
import { initialSearch, reduceSearch } from '../lib/search-state.js';

export function useSearch() {
  const [state, setState] = useState(initialSearch);
  const stopRef = useRef<() => void>();
  useEffect(() => () => stopRef.current?.(), []);

  const run = useCallback(async (query: Partial<SearchQuery>) => {
    stopRef.current?.();
    const controller = new AbortController();
    let stopStream: (() => void) | undefined;
    stopRef.current = () => { controller.abort(); stopStream?.(); };
    setState({ ...initialSearch, status: 'running' });

    try {
      const searchId = await startSearch(query, controller.signal);
      if (controller.signal.aborted) return;
      stopStream = streamSearch(searchId, (event) => {
        if (!controller.signal.aborted) setState((prev) => reduceSearch(prev, event));
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : 'Could not start the search.';
        setState((prev) => reduceSearch(prev, { type: 'search.error', fatal: true, message }));
      }
    }
  }, []);

  return { state, run };
}
